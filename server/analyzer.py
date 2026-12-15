"""BananaGuard two-tier pipeline:

1. Tier 1 (YOLO seg, SEG_MODEL) finds each banana leaf in the frame and its mask;
2. Tier 2 (YOLO cls, CLS_MODEL) classifies each leaf from its crop (black_sigatoka / healthy / other_disease);
3. severity = Black Sigatoka leaf area / all leaf area -> None / Low / Moderate / High / Severe.

A frame with no leaf found is not judged at all (no class, no severity), so the classifier is never asked
about sky, soil or the drone's own legs. The result keeps the field names the app, scans and sprayer read:
`lesions` are the leaves with Black Sigatoka, `lesion_count` how many, `lesion_pct` their share of leaf area.

Each model is optional: without Tier 1 the whole frame is classified (no severity); without Tier 2 the leaves
are only outlined; without both, frames pass through ("video only").
"""

from pathlib import Path

import cv2
import numpy as np

import config

# BGR
LEAF_COLORS = {"healthy": (94, 160, 79), "sigatoka": (40, 40, 230), "other": (40, 150, 245), None: (200, 200, 200)}
SEV_COLORS = {"None": (94, 160, 79), "Low": (60, 200, 230), "Moderate": (40, 150, 245),
              "High": (40, 90, 235), "Severe": (50, 40, 200)}


def _load(path, kind):
    """(model, error)"""
    if not path:
        return None, "no %s model set (%s_MODEL in .env)" % (kind, kind.upper())
    if not Path(path).exists():
        return None, "%s model file not found: %s" % (kind, path)
    try:
        from ultralytics import YOLO
        return YOLO(path), None
    except Exception as e:
        return None, "could not load %s model: %s" % (kind, e)


def _kind(label):
    """healthy / sigatoka / other, or None for an unclassified leaf."""
    if label is None:
        return None
    if config.is_sigatoka(label):
        return "sigatoka"
    return "healthy" if config.is_healthy(label) else "other"


def _crop(frame, box):
    """The leaf's box, padded by CROP_PAD of its size on each side and kept inside the frame."""
    H, W = frame.shape[:2]
    x1, y1, x2, y2 = box
    px, py = (x2 - x1) * config.CROP_PAD, (y2 - y1) * config.CROP_PAD
    x1, y1 = max(0, int(x1 - px)), max(0, int(y1 - py))
    x2, y2 = min(W, int(np.ceil(x2 + px))), min(H, int(np.ceil(y2 + py)))
    return frame[y1:y2, x1:x2]


class Analyzer:
    def __init__(self):
        self.cls_model, self.cls_error = _load(config.CLS_MODEL, "cls")
        self.seg_model, self.seg_error = _load(config.SEG_MODEL, "seg")
        if self.cls_model is not None and getattr(self.cls_model, "task", "classify") != "classify":
            self.cls_model, self.cls_error = None, "CLS_MODEL is a %s model, not a classifier" % self.cls_model.task
        if self.seg_model is not None and getattr(self.seg_model, "task", "segment") != "segment":
            self.seg_model, self.seg_error = None, "SEG_MODEL is a %s model, not segmentation" % self.seg_model.task
        self.device = config.DEVICE
        if not self.device and (self.cls_model or self.seg_model):
            try:
                import torch
                self.device = "mps" if torch.backends.mps.is_available() else "cpu"
            except ImportError:
                self.device = "cpu"
        self.runtime_error = None

    def _kw(self, model_path, **kw):
        if self.device and not model_path.endswith(".onnx"):
            kw["device"] = self.device
        return {"verbose": False, **kw}

    def status(self):
        return {
            "cls_loaded": self.cls_model is not None,
            "seg_loaded": self.seg_model is not None,
            "cls_error": self.cls_error,
            "seg_error": self.seg_error,
            "runtime_error": self.runtime_error,
            "cls_classes": list(self.cls_model.names.values()) if self.cls_model is not None else [],
            "seg_classes": list(self.seg_model.names.values()) if self.seg_model is not None else [],
            "device": self.device or None,
            "pipeline": "two-tier" if self.seg_model is not None else "whole-frame",
        }

    # ---- tier 2 ----------------------------------------------------------------------------------------
    def _classify(self, images):
        """[(label, conf, {label: prob})] for each image, in one batch."""
        if self.cls_model is None or not images:
            return [(None, None, {}) for _ in images]
        res = self.cls_model.predict(images, **self._kw(config.CLS_MODEL, imgsz=config.CLS_IMGSZ))
        out = []
        for c in res:
            p = c.probs
            out.append((c.names[int(p.top1)], float(p.top1conf),
                        {c.names[i]: float(v) for i, v in enumerate(p.data.tolist())}))
        return out

    def analyze(self, frame):
        """Returns (result dict, annotated frame)."""
        if self.seg_model is None:
            return self._whole_frame(frame)

        H, W = frame.shape[:2]
        out = {"leaf_class": None, "cls_conf": None, "healthy": None, "top": [],
               "segmented": True, "leaves": [], "leaf_count": 0,
               "lesions": [], "lesion_count": 0, "lesion_pct": 0.0,
               "leaf_pct": 0.0, "severity": None}

        # ---- tier 1: the leaves ----
        r = self.seg_model.predict(frame, **self._kw(config.SEG_MODEL, imgsz=config.SEG_IMGSZ,
                                                     conf=config.SEG_CONF, retina_masks=True))[0]
        leaves = []
        if r.masks is not None:
            masks = r.masks.data.cpu().numpy().astype(bool)
            if masks.shape[1:] != (H, W):
                masks = np.stack([cv2.resize(m.astype(np.uint8), (W, H), interpolation=cv2.INTER_NEAREST) > 0
                                  for m in masks])
            min_px = config.MIN_LEAF_PCT / 100.0 * H * W
            for mk, cf, bx in zip(masks, r.boxes.conf.cpu().numpy(), r.boxes.xyxy.cpu().numpy()):
                area = int(mk.sum())
                if area >= min_px:
                    leaves.append({"mask": mk, "seg_conf": float(cf), "box": [float(v) for v in bx], "area_px": area})

        # ---- tier 2: each leaf ----
        crops = [_crop(frame, lf["box"]) for lf in leaves]
        for lf, (label, conf, _probs) in zip(leaves, self._classify(crops)):
            lf.update(cls=label, conf=round(conf, 3) if conf is not None else None, kind=_kind(label))

        # ---- the frame's verdict ----
        all_leaf = np.zeros((H, W), bool)
        for lf in leaves:
            all_leaf |= lf["mask"]
        leaf_px = int(all_leaf.sum())
        out["leaf_count"] = len(leaves)
        out["leaf_pct"] = round(100.0 * leaf_px / (H * W), 1)
        out["leaves"] = [{"cls": lf["cls"], "conf": lf["conf"], "box": [int(v) for v in lf["box"]],
                          "area_px": lf["area_px"]} for lf in leaves]

        classified = [lf for lf in leaves if lf["kind"] is not None]
        if classified:
            # share of leaf area per class (overlapping masks are rare; each leaf counts its own area)
            area = {}
            for lf in classified:
                area[lf["cls"]] = area.get(lf["cls"], 0) + lf["area_px"]
            total = sum(area.values())
            out["top"] = [{"label": k, "conf": round(v / total, 3)}
                          for k, v in sorted(area.items(), key=lambda kv: -kv[1])][:3]
            # the worst kind present wins: Black Sigatoka, then another disease, then healthy
            for kind in ("sigatoka", "other", "healthy"):
                group = [lf for lf in classified if lf["kind"] == kind]
                if group:
                    best = max(group, key=lambda lf: lf["conf"])
                    out.update(leaf_class=best["cls"], cls_conf=best["conf"], healthy=(kind == "healthy"))
                    break

            sick = np.zeros((H, W), bool)
            for lf in classified:
                if lf["kind"] == "sigatoka":
                    sick |= lf["mask"]
                    out["lesions"].append({"cls": lf["cls"], "conf": lf["conf"],
                                           "box": [int(v) for v in lf["box"]], "area_px": lf["area_px"]})
            pct = 100.0 * int(sick.sum()) / max(1, leaf_px)
            out["lesion_count"] = len(out["lesions"])
            out["lesion_pct"] = round(min(pct, 100.0), 2)
            out["severity"] = config.severity_band(out["lesion_pct"])

        return out, _draw(frame, leaves, out)

    def _whole_frame(self, frame):
        """No Tier 1 model: classify the whole frame (no leaf check, no severity)."""
        out = {"leaf_class": None, "cls_conf": None, "healthy": None, "top": [],
               "segmented": False, "leaves": [], "leaf_count": 0,
               "lesions": [], "lesion_count": 0, "lesion_pct": 0.0, "leaf_pct": None, "severity": None}
        if self.cls_model is not None:
            label, conf, probs = self._classify([frame])[0]
            out.update(leaf_class=label, cls_conf=round(conf, 3), healthy=config.is_healthy(label))
            out["top"] = [{"label": k, "conf": round(v, 3)} for k, v in sorted(probs.items(), key=lambda kv: -kv[1])][:3]
            if out["healthy"]:
                out["severity"] = "None"
        return out, _header(frame.copy(), out)


def _draw(frame, leaves, out):
    """Each leaf tinted and outlined in its class colour, with its label, plus the header strip."""
    img = frame.copy()
    for lf in leaves:
        color = np.array(LEAF_COLORS[lf["kind"]], np.uint8)
        mk = lf["mask"]
        alpha = 0.45 if lf["kind"] in ("sigatoka", "other") else 0.25
        img[mk] = ((1 - alpha) * img[mk] + alpha * color).astype(np.uint8)
        contours, _ = cv2.findContours(mk.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(img, contours, -1, tuple(int(c) for c in color), 2, cv2.LINE_AA)
    for lf in leaves:
        if lf["cls"] is None:
            continue
        x1, y1 = int(lf["box"][0]), int(lf["box"][1])
        label = "%s %.0f%%" % (lf["cls"], lf["conf"] * 100)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        ty = max(y1, th + 6)
        cv2.rectangle(img, (x1, ty - th - 6), (x1 + tw + 6, ty), LEAF_COLORS[lf["kind"]], -1)
        cv2.putText(img, label, (x1 + 3, ty - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    return _header(img, out)


def _header(img, out):
    """A strip at the top with the verdict and the severity, so the annotated video stands on its own."""
    if out["segmented"]:
        if not out["leaf_count"]:
            text = "no banana leaf found"
        else:
            n = out["leaf_count"]
            text = "%d lea%s" % (n, "f" if n == 1 else "ves")
            if out["leaf_class"] is not None:
                text += "  |  %s  |  Black Sigatoka %d (%.1f%% of leaf area)  %s" % (
                    out["leaf_class"], out["lesion_count"], out["lesion_pct"], out["severity"])
    elif out["leaf_class"] is not None:
        text = "%s %.0f%%" % (out["leaf_class"], out["cls_conf"] * 100)
    else:
        return img
    scale = max(0.45, img.shape[1] / 1100)
    (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, 1)
    color = SEV_COLORS.get(out["severity"] or "", (90, 90, 90))
    cv2.rectangle(img, (0, 0), (tw + 16, th + 14), color, -1)
    cv2.putText(img, text, (8, th + 6), cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255), 1, cv2.LINE_AA)
    return img
