"""A pinned frozen backbone. Only the supervised classification head is trained."""

import hashlib
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torchvision.models import MobileNet_V3_Small_Weights, mobilenet_v3_small

from .data import decode_image
from .taxonomy import EXTRACTOR


class ImageFeatures:
    def __init__(self, backbone_file=None):
        torch.set_num_threads(2)
        self.weights = MobileNet_V3_Small_Weights.IMAGENET1K_V1
        self.network = mobilenet_v3_small(weights=None if backbone_file else self.weights).eval()
        self.network.classifier = torch.nn.Identity()
        if backbone_file:
            from .localized_cnn import load_weights
            load_weights(self.network, backbone_file)
        for parameter in self.network.parameters():
            parameter.requires_grad_(False)
        # Letterbox preserves edge hazards; preprocessing is identical at training and inference.
        self.transform = self.weights.transforms(resize_size=224, crop_size=224)

    def images(self, images):
        frames = []
        for image in images:
            contained = ImageOps.contain(image, (224, 224), Image.Resampling.BILINEAR)
            frame = Image.new("RGB", (224, 224), (124, 116, 104))
            frame.paste(contained, ((224 - contained.width) // 2, (224 - contained.height) // 2))
            frames.append(self.transform(frame))
        with torch.inference_mode():
            features = self.network(torch.stack(frames)).cpu().numpy().astype(np.float64)
        return features / np.maximum(np.linalg.norm(features, axis=1, keepdims=True), 1e-12)

    def samples(self, rows, cache_dir=None, batch_size=16):
        cache = Path(cache_dir) if cache_dir else None
        if cache:
            cache.mkdir(parents=True, exist_ok=True)
        results = [None] * len(rows)
        missing = []
        for index, row in enumerate(rows):
            key = hashlib.sha256(f"{EXTRACTOR}:{row.sha256}".encode()).hexdigest()
            filename = cache / (key + ".npy") if cache else None
            if filename and filename.exists():
                value = np.load(filename, allow_pickle=False)
                if value.shape != (576,) or not np.isfinite(value).all():
                    raise ValueError("Invalid cached image features; clear the private feature cache")
                results[index] = value
            else:
                missing.append((index, row, filename))
        for start in range(0, len(missing), batch_size):
            chunk = missing[start:start + batch_size]
            encoded = self.images([decode_image(row.file.read_bytes()) for _, row, _ in chunk])
            for (index, _, filename), value in zip(chunk, encoded):
                results[index] = value
                if filename:
                    np.save(filename, value, allow_pickle=False)
        return np.asarray(results)
