"""
=============================================================================
# Module: Machine Learning Disease Diagnostics Pipeline
# Authorship: Machine Learning Engineering Team (ML_Project)
# Component: /ml/pipelines/infer_disease.py
# Description: EfficientNetB3 CNN diagnostic engine for poultry fecal dropping
#              preliminary screening, confidence thresholding, and veterinary
#              treatment advisory.
=============================================================================
"""

import json
import os
import sys

# ──────────────────────────────────────────────────────────────
# Configurable constants
# ──────────────────────────────────────────────────────────────
CONFIDENCE_THRESHOLD = 0.70
CLASSES = ["Coccidiosis", "Healthy", "Newcastle Disease", "Salmonella"]
IMAGE_SIZE = (300, 300)

# Disease diagnostic descriptions and advisory
DISEASE_INFO = {
    "Coccidiosis": {
        "description": "Preliminary screening indicates features consistent with Coccidiosis (bloody, reddish-brown mucus in droppings caused by Eimeria parasites). Not a confirmed veterinary diagnosis.",
        "symptoms": "Bloody droppings, ruffled feathers, lethargy, decreased feed intake.",
        "recommended_treatment": "Veterinary confirmation is required before starting any anticoccidial medication. Keep litter dry and isolate visibly weak birds pending veterinary evaluation."
    },
    "Salmonella": {
        "description": "Preliminary screening indicates features consistent with Salmonella (chalky white or yellowish-green watery diarrhea). Not a confirmed veterinary diagnosis.",
        "symptoms": "Watery yellow/white diarrhea, pasting of vent, loss of appetite, depression.",
        "recommended_treatment": "Veterinary and laboratory confirmation is required before administering any antibiotic. Isolate affected birds and sanitize drinkers pending veterinary guidance."
    },
    "Newcastle Disease": {
        "description": "Preliminary screening indicates features consistent with Newcastle Disease (bright greenish watery droppings). Not a confirmed veterinary diagnosis.",
        "symptoms": "Green diarrhea, twisted neck (torticollis), gasping for air, sudden drop in egg yield.",
        "recommended_treatment": "Viral disease (no direct cure). Immediately isolate affected birds, enforce strict biosecurity, and contact a qualified veterinarian or livestock officer."
    },
    "Healthy": {
        "description": "Preliminary screening indicates normal, firm greyish-brown fecal droppings with a distinct white uric acid cap. Not a confirmed veterinary diagnosis.",
        "symptoms": "Birds appear active and alert with normal dropping consistency.",
        "recommended_treatment": "Maintain good biosecurity, clean drinking water, and standard flock nutrition; consult a veterinarian if clinical signs appear."
    },
    "Unidentified": {
        "description": "Diagnostic confidence is below the 70% threshold. The image could not be confidently classified as a known poultry dropping category.",
        "symptoms": "Inconclusive visual features; image may be unclear, poorly lit, or outside the trained poultry dropping classes.",
        "recommended_treatment": "Capture a clear, well-lit photo of poultry fecal droppings and retry, or consult a qualified veterinarian."
    }
}


def _ensure_keras_home():
    """Ensure KERAS_HOME points to a readable/writable directory."""
    if "KERAS_HOME" in os.environ:
        return
    default_keras_dir = os.path.join(os.path.expanduser("~"), ".keras")
    try:
        os.makedirs(default_keras_dir, exist_ok=True)
        keras_cfg = os.path.join(default_keras_dir, "keras.json")
        if os.path.exists(keras_cfg):
            with open(keras_cfg, "r", encoding="utf-8"):
                pass
    except PermissionError:
        fallback_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".keras_cache")
        os.makedirs(fallback_dir, exist_ok=True)
        os.environ["KERAS_HOME"] = os.path.abspath(fallback_dir)


def _resolve_model_path():
    """Resolve the trained EfficientNetB3 Keras model path."""
    env_model_path = os.environ.get("DISEASE_MODEL_PATH", "").strip()
    if env_model_path:
        return env_model_path if os.path.exists(env_model_path) else None

    script_dir = os.path.dirname(os.path.abspath(__file__))
    candidate = os.path.abspath(os.path.join(script_dir, "..", "models", "poultry_disease_model_best.keras"))
    return candidate if os.path.exists(candidate) else None


def _load_and_preprocess_image(image_path):
    """Load image, convert to RGB, resize to 300x300, and preserve 0-255 pixel range."""
    from PIL import Image
    import numpy as np

    with Image.open(image_path) as raw_img:
        rgb_img = raw_img.convert("RGB")
        resized_img = rgb_img.resize(IMAGE_SIZE)
        # Preserve evaluated 0-255 float32 pixel range (no external normalization)
        img_array = np.asarray(resized_img, dtype=np.float32)

    return np.expand_dims(img_array, axis=0)


def infer(image_path):
    """Run EfficientNetB3 CNN disease screening on input poultry image."""
    if not os.path.exists(image_path):
        return {
            "success": False,
            "identified": False,
            "error": "PREDICTION_ERROR",
            "message": f"Image file not found at '{image_path}'"
        }

    # Validate image integrity before loading TensorFlow
    try:
        from PIL import Image
        with Image.open(image_path) as img:
            img.verify()
    except Exception as e:
        return {
            "success": False,
            "identified": False,
            "error": "PREDICTION_ERROR",
            "message": f"Invalid or corrupted image file: {str(e)}"
        }

    model_path = _resolve_model_path()
    if not model_path:
        return {
            "success": False,
            "identified": False,
            "error": "PREDICTION_SERVICE_ERROR",
            "message": "Disease classification model file not found."
        }

    try:
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
        _ensure_keras_home()

        import numpy as np
        import tensorflow as tf

        model = tf.keras.models.load_model(model_path, compile=False)
    except Exception as e:
        return {
            "success": False,
            "identified": False,
            "error": "PREDICTION_SERVICE_ERROR",
            "message": f"Failed to load disease classification model: {str(e)}"
        }

    try:
        img_batch = _load_and_preprocess_image(image_path)
        preds = model.predict(img_batch, verbose=0)[0]

        pred_sum = float(np.sum(preds))
        if pred_sum < 0.99 or pred_sum > 1.01 or float(np.min(preds)) < 0.0:
            exp_preds = np.exp(preds - np.max(preds))
            probabilities_arr = exp_preds / np.sum(exp_preds)
        else:
            probabilities_arr = preds

        max_idx = int(np.argmax(probabilities_arr))
        top_class = CLASSES[max_idx] if max_idx < len(CLASSES) else f"Class_{max_idx}"
        confidence = float(probabilities_arr[max_idx])

        probabilities = {
            CLASSES[i] if i < len(CLASSES) else f"Class_{i}": round(float(probabilities_arr[i]), 4)
            for i in range(len(probabilities_arr))
        }

        is_identified = confidence >= CONFIDENCE_THRESHOLD
        predicted_class = top_class if is_identified else "Unidentified"
        info = DISEASE_INFO.get(predicted_class, {})

        return {
            "success": True,
            "identified": is_identified,
            "prediction": predicted_class,
            "confidence": round(confidence, 4),
            "threshold": CONFIDENCE_THRESHOLD,
            "probabilities": probabilities,
            "model_source": "keras_cnn_checkpoint",
            "advisory": info
        }
    except Exception as e:
        return {
            "success": False,
            "identified": False,
            "error": "PREDICTION_SERVICE_ERROR",
            "message": f"CNN inference failed: {str(e)}"
        }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({
            "success": False,
            "identified": False,
            "error": "PREDICTION_ERROR",
            "message": "Missing image path argument."
        }))
        sys.exit(1)

    input_image_path = sys.argv[1]
    result = infer(input_image_path)
    print(json.dumps(result))
