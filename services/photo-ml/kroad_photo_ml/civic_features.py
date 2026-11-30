"""Shared fixed Large backbone, mean and peak evidence, identical input geometry."""

import hashlib
from pathlib import Path

import numpy as np
import torch
from torchvision.models import MobileNet_V3_Large_Weights, mobilenet_v3_large

from .data import decode_image
from .localized_cnn import tensor, load_weights
from .localized_cnn import NORMALIZE
from PIL import Image

EXTRACTOR = "mobilenet_v3_large.imagenet1k_v2.letterbox224.avgmax1920.v1"
SQUARE_EXTRACTOR = "mobilenet_v3_large.imagenet1k_v2.resize224.avgmax1920.v2"
DIMENSION = 1920


class CivicFeatures:
    def __init__(self, backbone_file=None, geometry="letterbox"):
        torch.set_num_threads(2)
        self.network = mobilenet_v3_large(weights=None if backbone_file else MobileNet_V3_Large_Weights.IMAGENET1K_V2).features.eval()
        if backbone_file:
            load_weights(self.network, backbone_file)
        if geometry not in {"letterbox", "resize_square"}:
            raise ValueError("Unknown civic feature geometry")
        self.geometry = geometry
        self.extractor_id = SQUARE_EXTRACTOR if geometry == "resize_square" else EXTRACTOR
        for parameter in self.network.parameters():
            parameter.requires_grad_(False)

    def images(self, images):
        with torch.inference_mode():
            feature_map = self.network(torch.stack([NORMALIZE(image.resize((224, 224), Image.Resampling.BILINEAR)) if self.geometry == "resize_square" else tensor(image) for image in images]))
            average, peak = feature_map.mean((2, 3)), feature_map.amax((2, 3))
            features = torch.cat((torch.nn.functional.normalize(average, dim=1), torch.nn.functional.normalize(peak, dim=1)), dim=1)
        return features.cpu().numpy().astype(np.float64)

    def samples(self, rows, cache_dir=None, batch_size=8, progress=None):
        cache = Path(cache_dir) if cache_dir else None
        if cache:
            cache.mkdir(parents=True, exist_ok=True)
        result, missing = [None] * len(rows), []
        for index, row in enumerate(rows):
            key = hashlib.sha256((self.extractor_id + ":" + row.sha256).encode()).hexdigest()
            file = cache / (key + ".npy") if cache else None
            if file and file.exists():
                value = np.load(file, allow_pickle=False)
                if value.shape != (DIMENSION,) or not np.isfinite(value).all():
                    raise ValueError("Invalid civic feature cache")
                result[index] = value
            else:
                missing.append((index, row, file))
        for start in range(0, len(missing), batch_size):
            part = missing[start:start + batch_size]
            encoded = self.images([decode_image(row.file.read_bytes()) for _, row, _ in part])
            for (index, _, file), values in zip(part, encoded):
                result[index] = values
                if file:
                    np.save(file, values, allow_pickle=False)
            if progress and start % 200 == 0:
                progress(f"Civic visual features {min(start + batch_size, len(missing))}/{len(missing)}", flush=True)
        return np.asarray(result)
