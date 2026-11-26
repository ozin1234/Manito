import argparse
import json
import os
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description="K-ROAD photo ML: prepare, train, evaluate, predict and serve")
    commands = parser.add_subparsers(dest="command", required=True)
    prepare = commands.add_parser("prepare", help="Create an unverified label template; never auto-label with Gemini")
    prepare.add_argument("image_root")
    prepare.add_argument("output")
    public = commands.add_parser("prepare-public", help="Download the authors' MIT-licensed annotated road dataset")
    public.add_argument("output")
    public.add_argument("--archive")
    validate = commands.add_parser("validate", help="Check verification, permissions, images and leakage")
    validate.add_argument("manifest")
    validate.add_argument("--image-root")
    training = commands.add_parser("train")
    training.add_argument("manifest")
    training.add_argument("output")
    training.add_argument("--image-root")
    training.add_argument("--dataset-kind", choices=("field", "public_pilot", "synthetic"), required=True)
    training.add_argument("--cache-dir")
    predict = commands.add_parser("predict")
    predict.add_argument("model")
    predict.add_argument("photo")
    evaluate = commands.add_parser("evaluate", help="Read the frozen validation and test report")
    evaluate.add_argument("model")
    serving = commands.add_parser("serve")
    serving.add_argument("model")
    serving.add_argument("--host", default="127.0.0.1")
    serving.add_argument("--port", default=8791, type=int)
    args = parser.parse_args()
    if args.command == "prepare":
        from .data import prepare_manifest
        result = {"unverifiedRows": prepare_manifest(args.image_root, args.output)}
    elif args.command == "prepare-public":
        from .public_data import prepare_public
        result = prepare_public(args.output, args.archive)
    elif args.command == "validate":
        from .data import read_manifest, check_training_splits
        rows = read_manifest(args.manifest, args.image_root)
        splits, classes = check_training_splits(rows)
        result = {"samples": len(rows), "classes": classes, "counts": {key: len(value) for key, value in splits.items()}}
    elif args.command == "train":
        from .train import train
        result = train(args.manifest, args.output, args.image_root, args.dataset_kind, args.cache_dir, progress=lambda message: print(message, file=sys.stderr, flush=True))
    elif args.command == "evaluate":
        result = json.loads((Path(args.model) / "evaluation.json").read_text(encoding="utf-8"))
    else:
        from .model import PhotoModel
        model = PhotoModel(args.model)
        if args.command == "predict":
            from .data import decode_image
            result = model.predict(decode_image(Path(args.photo).read_bytes()))
        else:
            from .server import make_server
            server = make_server(model, os.environ.get("KROAD_PHOTO_ML_TOKEN"), args.host, args.port)
            print(f"K-ROAD photo ML listening on {args.host}:{server.server_port}; {model.metadata['datasetKind']}", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass
            finally:
                server.server_close()
            return 0
    print(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError) as error:
        print(f"Photo ML: {error}", file=sys.stderr)
        sys.exit(2)
