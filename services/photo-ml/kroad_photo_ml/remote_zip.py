"""Read licensed public ZIP members using ordinary, validated HTTP byte ranges.

This avoids downloading the entire 13GB RDD archive. No authentication bypass,
scraping of private sources, or persisted signed download URLs is involved.
"""

import io
import re
import threading
import time
import struct
from datetime import datetime, timezone
from urllib.parse import urlparse, parse_qs
from uuid import uuid4

import requests
import urllib.error
import urllib.request
from pathlib import Path


class RemoteZipReader(io.RawIOBase):
    def __init__(self, public_url, expected_size, cache):
        super().__init__()
        self.url = public_url
        self.size = expected_size
        self.position = 0
        self.cache = Path(cache).resolve()
        self.cache.mkdir(parents=True, exist_ok=True)
        self.ranges = []
        self.lock = threading.Lock()
        self.sessions = threading.local()
        self.direct_url, self.direct_deadline = None, 0
        for file in self.cache.glob("*.bin"):
            match = re.fullmatch(r"(\d+)-(\d+)\.bin", file.name)
            if match:
                start, end = map(int, match.groups())
                if file.stat().st_size != end - start + 1:
                    raise ValueError("Incomplete public ZIP range cache")
                self.ranges.append((start, end, file))

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=0):
        value = offset if whence == 0 else self.position + offset if whence == 1 else self.size + offset
        if value < 0 or value > self.size:
            raise ValueError("Invalid archive seek")
        self.position = value
        return value

    def fetch(self, start, end):
        end = min(end, self.size - 1)
        with self.lock:
            for left, right, file in self.ranges:
                if left <= start and end <= right:
                    return left, file
        if not 0 <= start <= end < self.size or end - start > 64_000_000:
            raise ValueError("Invalid or oversized archive byte range")
        filename = self.cache / f"{start}-{end}.bin"
        temporary = filename.with_suffix("." + uuid4().hex + ".part")
        for attempt in range(3):
            try:
                if not hasattr(self.sessions, "client"):
                    self.sessions.client = requests.Session()
                # Reuse connections and only unexpired publisher-authorized URLs.
                # A range-bound signature is never reused for another byte range.
                url = self.direct_url if time.time() < self.direct_deadline else self.url
                with self.sessions.client.get(url, headers={"Range": f"bytes={start}-{end}", "Cache-Control": "no-cache", "Accept-Encoding": "identity"},
                                              stream=True, timeout=(15, 45)) as response:
                    if response.status_code >= 400:
                        raise urllib.error.HTTPError(self.url, response.status_code, "Public archive response", response.headers, None)
                    expected = f"bytes {start}-{end}/{self.size}"
                    if response.status_code != 206 or response.headers.get("Content-Range") != expected:
                        raise ValueError("Public host did not honor the requested byte range")
                    query = parse_qs(urlparse(response.url).query)
                    if "range" not in ";".join(query.get("X-Amz-SignedHeaders", [])).lower():
                        issued = query.get("X-Amz-Date", [None])[0]
                        lifetime = query.get("X-Amz-Expires", [None])[0]
                        deadline = 0
                        if issued and lifetime:
                            deadline = datetime.strptime(issued, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).timestamp() + int(lifetime) - 45
                        elif query.get("Expires", [""])[0].isdigit():
                            deadline = int(query["Expires"][0]) - 45
                        if deadline > time.time():
                            self.direct_url, self.direct_deadline = response.url, min(deadline, time.time() + 300)
                    received, started = 0, time.monotonic()
                    with temporary.open("xb") as output:
                        for chunk in response.iter_content(chunk_size=256 * 1024):
                            received += len(chunk)
                            if received > end - start + 1 or time.monotonic() - started > 120:
                                raise ValueError("Archive range exceeded its size or transfer deadline")
                            output.write(chunk)
                if received != end - start + 1:
                    raise ValueError("Incomplete archive byte range")
                temporary.replace(filename)
                with self.lock:
                    self.ranges.append((start, end, filename))
                return start, filename
            except urllib.error.HTTPError as error:
                if error.code not in {408, 429, 500, 502, 503, 504} or attempt == 2:
                    raise
                time.sleep(min(10, 2 ** (attempt + 1)))
            except (urllib.error.URLError, TimeoutError, ConnectionError, requests.RequestException):
                if attempt == 2:
                    raise urllib.error.URLError("Public archive connection failed after bounded retries") from None
                time.sleep(2 ** (attempt + 1))
            finally:
                if temporary.exists():
                    temporary.unlink()
        raise ValueError("Public archive download unavailable")

    def prefetch_member(self, info):
        # Public RDD local headers are small. ZipFile still validates filenames,
        # decompression and CRC32; a missing range is fetched normally if needed.
        return self.fetch(info.header_offset, info.header_offset + info.compress_size + 4096)

    def prefetch(self, infos, workers=2, progress=None):
        from concurrent.futures import ThreadPoolExecutor
        spans = []
        for info in sorted(infos, key=lambda item: item.header_offset):
            start, end = info.header_offset, min(self.size - 1, info.header_offset + info.compress_size + 4096)
            if spans and start - spans[-1][1] <= 65536 and end - spans[-1][0] <= 4_000_000:
                spans[-1] = (spans[-1][0], max(spans[-1][1], end))
            else:
                spans.append((start, end))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            for index, _ in enumerate(executor.map(lambda span: self.fetch(*span), spans), 1):
                if progress and index % 20 == 0:
                    progress(f"Fetched {index}/{len(spans)} public archive ranges", flush=True)

    def read(self, size=-1):
        if size is None or size < 0:
            size = self.size - self.position
        size = min(size, self.size - self.position)
        if not size:
            return b""
        start, filename = self.fetch(self.position, self.position + size - 1)
        with filename.open("rb") as file:
            file.seek(self.position - start)
            result = file.read(size)
        self.position += len(result)
        return result


class ZipSlice(io.RawIOBase):
    """Seek inside a ZIP_STORED member without copying the enclosing archive."""
    def __init__(self, parent, info):
        if info.compress_type != 0:
            raise ValueError("Nested public archive must be stored without recompression")
        parent.seek(info.header_offset)
        header = parent.read(30)
        if header[:4] != b"PK\x03\x04":
            raise ValueError("Invalid nested archive header")
        filename_length, extra_length = struct.unpack_from("<HH", header, 26)
        self.parent = parent
        self.base = info.header_offset + 30 + filename_length + extra_length
        self.size = info.file_size
        self.position = 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=0):
        value = offset if whence == 0 else self.position + offset if whence == 1 else self.size + offset
        if not 0 <= value <= self.size:
            raise ValueError("Invalid nested archive seek")
        self.position = value
        return value

    def read(self, size=-1):
        size = min(self.size - self.position, size if size >= 0 else self.size)
        self.parent.seek(self.base + self.position)
        result = self.parent.read(size)
        self.position += len(result)
        return result

    def prefetch(self, infos, workers=2, progress=None):
        from concurrent.futures import ThreadPoolExecutor
        spans = []
        for info in sorted(infos, key=lambda item: item.header_offset):
            start = self.base + info.header_offset
            end = min(self.base + self.size - 1, start + info.compress_size + 4096)
            if spans and start - spans[-1][1] <= 65536 and end - spans[-1][0] <= 4_000_000:
                spans[-1] = (spans[-1][0], max(spans[-1][1], end))
            else:
                spans.append((start, end))
        with ThreadPoolExecutor(max_workers=workers) as executor:
            for index, _ in enumerate(executor.map(lambda span: self.parent.fetch(*span), spans), 1):
                if progress and index % 20 == 0:
                    progress(f"Fetched {index}/{len(spans)} public archive ranges", flush=True)
