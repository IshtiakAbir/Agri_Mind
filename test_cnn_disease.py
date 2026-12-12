import os
os.environ["TF_CPP_MIN_LOG_LEVEL"] = "2"

import random
import numpy as np
import tensorflow as tf
from pathlib import Path
from collections import Counter

from ml.pipelines.infer_disease import _load_and_preprocess_image

DATASET = Path(r"E:\KaggleDatasets\datasets\kausthubkannan\poultry-diseases-detection\versions\1\poultry_diseases")

MODEL = Path(r"E:\Agri_mind\ml\models\poultry_disease_model_best.keras")

CLASSES = [
    "Coccidiosis",
    "Healthy",
    "Newcastle Disease",
    "Salmonella"
]

FOLDERS = {
    "cocci": "Coccidiosis",
    "healthy": "Healthy",
    "ncd": "Newcastle Disease",
    "salmo": "Salmonella"
}

THRESHOLD = 0.70

random.seed(42)

print("Loading original EfficientNetB3 model...")

model = tf.keras.models.load_model(MODEL, compile=False)

print("Model loaded successfully.")
print("Model input:", model.input_shape)
print("Model output:", model.output_shape)

results = []
confusion = np.zeros((4, 4), dtype=int)

for folder, actual in FOLDERS.items():

    images = sorted((DATASET / folder).rglob("*.jpg"))
    samples = random.sample(images, min(25, len(images)))

    print(f"\nTesting {actual}: {len(samples)} images")

    for i, img in enumerate(samples, 1):

        x = _load_and_preprocess_image(str(img))

        p = np.asarray(model.predict(x, verbose=0)[0])

        if not np.all(np.isfinite(p)):
            raise ValueError("Invalid model output")

        if abs(float(p.sum()) - 1.0) > 0.01 or p.min() < 0:
            p = np.exp(p - p.max())
            p = p / p.sum()

        idx = int(np.argmax(p))
        predicted = CLASSES[idx]
        confidence = float(p[idx])
        accepted = confidence >= THRESHOLD

        confusion[CLASSES.index(actual), idx] += 1

        results.append({
            "actual": actual,
            "predicted": predicted,
            "confidence": confidence,
            "accepted": accepted,
            "correct": predicted == actual
        })

        print(
            f"{i:02d}/{len(samples)} | "
            f"Actual: {actual} | "
            f"Predicted: {predicted} | "
            f"Confidence: {confidence:.2%} | "
            f"{'Accepted' if accepted else 'Unidentified'}"
        )

print("\n" + "=" * 65)
print("FINAL MODEL TEST REPORT")
print("=" * 65)

total = len(results)
correct = sum(r["correct"] for r in results)
accepted = [r for r in results if r["accepted"]]
rejected = total - len(accepted)

print("Total images:", total)
print("Correct predictions:", correct)
print(f"Raw accuracy: {correct / total:.2%}")
print(f"Average confidence: {np.mean([r['confidence'] for r in results]):.2%}")
print("Accepted predictions:", len(accepted))
print("Unidentified predictions:", rejected)
print(f"Acceptance rate: {len(accepted) / total:.2%}")

if accepted:
    print(f"Accepted accuracy: {sum(r['correct'] for r in accepted) / len(accepted):.2%}")

print("\nCLASS-WISE RESULTS")

for cls in CLASSES:
    rows = [r for r in results if r["actual"] == cls]

    if not rows:
        continue

    print(
        f"{cls}: "
        f"Accuracy={sum(r['correct'] for r in rows)/len(rows):.2%}, "
        f"AvgConfidence={np.mean([r['confidence'] for r in rows]):.2%}, "
        f"Unidentified={sum(not r['accepted'] for r in rows)}/{len(rows)}"
    )

print("\nCONFUSION MATRIX")
print("Class order:", CLASSES)
print("Rows = Actual, Columns = Predicted")
print(confusion)

print("\nPREDICTED CLASS DISTRIBUTION")
print(dict(Counter(r["predicted"] for r in results)))

print("\nTHRESHOLD COMPARISON")

for t in [0.50, 0.60, 0.70, 0.80, 0.90]:
    selected = [r for r in results if r["confidence"] >= t]
    acc = sum(r["correct"] for r in selected) / len(selected) if selected else None
    acc_text = f"{acc:.2%}" if acc is not None else "N/A"

    print(
        f"Threshold={t:.0%} | "
        f"Accepted={len(selected)}/{total} | "
        f"Accuracy={acc_text}"
    )

print("\nTEST COMPLETED")
