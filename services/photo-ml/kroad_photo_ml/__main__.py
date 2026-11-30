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
    recall_prepare = commands.add_parser("recall-prepare", help="Prepare box-labeled development and reserved external-country photos")
    recall_prepare.add_argument("output")
    recall_prepare.add_argument("--source-dir", default=".local/photo-ml/recall-v1/sources")
    recall_prepare.add_argument("--cache-dir", default=".local/photo-ml/recall-v1/rdd-cache")
    recall_train = commands.add_parser("recall-train", help="Fine-tune a full-scene center CNN using development countries only")
    recall_train.add_argument("manifest")
    recall_train.add_argument("output")
    recall_train.add_argument("--epochs", type=int, default=10)
    recall_train.add_argument("--samples-per-epoch", type=int, default=3000)
    recall_train.add_argument("--batch-size", type=int, default=8)
    recall_evaluate = commands.add_parser("recall-evaluate", help="Seal the unchanged model against both reserved countries")
    recall_evaluate.add_argument("manifest")
    recall_evaluate.add_argument("model")
    legacy_compare = commands.add_parser("recall-compare-legacy", help="Paired diagnostic on the previously viewed Brazil test set")
    legacy_compare.add_argument("manifest")
    legacy_compare.add_argument("old_model")
    legacy_compare.add_argument("model")
    external_compare = commands.add_parser("recall-compare-baseline", help="Compare the old model on the same sealed fresh external cohort")
    external_compare.add_argument("manifest")
    external_compare.add_argument("old_model")
    external_compare.add_argument("model")
    external_compare.add_argument("--calibration")
    baseline_calibrate = commands.add_parser("recall-calibrate-baseline", help="Freeze an old-model threshold on development validation only")
    baseline_calibrate.add_argument("manifest")
    baseline_calibrate.add_argument("old_model")
    baseline_calibrate.add_argument("output")
    civic_prepare = commands.add_parser("civic-prepare", help="Prepare litter, road damage, flood and unknown controls in three categories")
    civic_prepare.add_argument("output")
    civic_prepare.add_argument("--source-dir", default=".local/photo-ml/civic-v1/sources")
    civic_prepare.add_argument("--recall-manifest", default=".local/photo-ml/recall-v1/data-v3/manifest.jsonl")
    civic_train = commands.add_parser("civic-train", help="Train independent heads without treating missing issue annotations as negatives")
    civic_train.add_argument("manifest")
    civic_train.add_argument("output")
    civic_train.add_argument("--cache-dir")
    litter = commands.add_parser("civic-expand-litter", help="Add untouched full-scene litter/pile capture groups and retire the old litter test")
    litter.add_argument("manifest")
    litter.add_argument("output")
    litter.add_argument("--source-dir", default=".local/photo-ml/civic-v1/sources")
    pooled_train = commands.add_parser("pooled-train", help="Fit an alternative on the same development cohort without reading test photos")
    pooled_train.add_argument("manifest")
    pooled_train.add_argument("output")
    pooled_train.add_argument("--cache-dir")
    bundle = commands.add_parser("bundle-create", help="Package a sealed road specialist with shadow evidence for other categories")
    bundle.add_argument("primary")
    bundle.add_argument("civic")
    bundle.add_argument("output")
    bundle.add_argument("--rejected-road-candidate")
    ssd_train = commands.add_parser("ssd-train", help="Fine-tune an object detector on human boxes and full-scene controls")
    ssd_train.add_argument("manifest")
    ssd_train.add_argument("output")
    ssd_train.add_argument("--epochs", type=int, default=6)
    ssd_train.add_argument("--batch-size", type=int, default=4)
    ssd_train.add_argument("--warm-start")
    select = commands.add_parser("select-specialist", help="Freeze a same-validation-cohort choice before external testing")
    select.add_argument("output")
    select.add_argument("models", nargs="+")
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
    elif args.command == "recall-prepare":
        from .recall_data import prepare_recall_data, download_italy
        download_italy(args.source_dir)
        result = prepare_recall_data(args.output, args.source_dir, args.cache_dir)
    elif args.command == "recall-train":
        from .recall_train import train_localized
        if not 1 <= args.epochs <= 30 or not 1 <= args.batch_size <= 64 or not 100 <= args.samples_per_epoch <= 20000:
            raise ValueError("Invalid localized training limits")
        result = train_localized(args.manifest, args.output, args.epochs, args.samples_per_epoch, args.batch_size)
    elif args.command == "recall-evaluate":
        from .recall_train import evaluate_external
        result = evaluate_external(args.manifest, args.model)
    elif args.command == "recall-compare-legacy":
        from .recall_train import compare_legacy
        result = compare_legacy(args.manifest, args.old_model, args.model)
    elif args.command == "recall-compare-baseline":
        from .recall_train import compare_external_baseline
        result = compare_external_baseline(args.manifest, args.old_model, args.model, calibration=args.calibration)
    elif args.command == "recall-calibrate-baseline":
        from .recall_train import calibrate_baseline
        result = calibrate_baseline(args.manifest, args.old_model, args.output)
    elif args.command == "civic-prepare":
        from .civic_data import prepare_civic
        result = prepare_civic(args.output, args.source_dir, args.recall_manifest)
    elif args.command == "civic-train":
        from .civic_train import train_civic
        result = train_civic(args.manifest, args.output, args.cache_dir)
    elif args.command == "civic-expand-litter":
        from .street_litter import expand_litter
        result = expand_litter(args.manifest, args.output, args.source_dir)
    elif args.command == "pooled-train":
        from .pooled_recall import train_pooled
        result = train_pooled(args.manifest, args.output, args.cache_dir)
    elif args.command == "bundle-create":
        from .bundle import create_bundle
        result = create_bundle(args.primary, args.civic, args.output, rejected_candidate=args.rejected_road_candidate)
    elif args.command == "ssd-train":
        from .ssd_train import train_ssd
        if not 1 <= args.epochs <= 30 or not 2 <= args.batch_size <= 32:
            raise ValueError("Invalid SSD training limits")
        result = train_ssd(args.manifest, args.output, args.epochs, args.batch_size, warm_start=args.warm_start)
    elif args.command == "select-specialist":
        from .selection import select_candidate
        result = select_candidate(args.output, args.models)
    elif args.command == "evaluate":
        from .model import read_evaluation
        result = read_evaluation(args.model)
    else:
        from .model import load_photo_model
        model = load_photo_model(args.model)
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
