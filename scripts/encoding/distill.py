"""Build the offline math vocabulary. No network, notes or benchmark files."""
import argparse
import json
import re
import unicodedata
from pathlib import Path

import numpy as np
import onnxruntime as ort

HERE = Path(__file__).resolve().parent
DIM = 96
ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"


def encode(phrase, vocab):
    tokens = [vocab["[CLS]"]]
    for word in re.findall(r"[a-z0-9]+|[^\s]", unicodedata.normalize("NFKC", phrase.lower())):
        # Standard WordPiece on the small, presegmented bilingual vocabulary.
        start = 0
        pieces = []
        while start < len(word):
            for stop in range(len(word), start, -1):
                part = ("" if not start else "##") + word[start:stop]
                if part in vocab:
                    pieces.append(vocab[part])
                    start = stop
                    break
            else:
                pieces = [vocab["[UNK]"]]
                break
        tokens.extend(pieces)
    return tokens + [vocab["[SEP]"]]


def unit(rows):
    return rows / np.maximum(1e-10, np.linalg.norm(rows, axis=1, keepdims=True))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path, help="Unmodified model_quantized.onnx and vocab.txt")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    source = (HERE / "vocabulary.txt").read_text(encoding="utf8")
    groups = [s.split(";") for s in source.splitlines() if s and not s.startswith("#")]
    words = [word.strip() for group in groups for word in group]
    vocab = {w: i for i, w in enumerate((args.directory / "vocab.txt").read_text(encoding="utf8").splitlines())}
    inputs = [encode(w, vocab) for w in words]
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    network = ort.InferenceSession(str(args.directory / "model_quantized.onnx"),
                                   providers=["CPUExecutionProvider"], sess_options=options)
    features = []
    for offset in range(0, len(inputs), 16):
        batch = inputs[offset:offset+16]
        ids = np.zeros((len(batch), max(map(len, batch))), np.int64)
        for i, seq in enumerate(batch):
            ids[i, :len(seq)] = seq
        result, = network.run(["last_hidden_state"], {
            "input_ids": ids, "attention_mask": (ids != 0).astype(np.int64),
            "token_type_ids": np.zeros_like(ids)})
        features.append(result[:, 0, :])
    original = unit(np.vstack(features).astype(np.float64))
    features = original - original.mean(axis=0)
    # Pool descriptions from the same mathematical topic, then project
    # their embeddings into the domain-specific principal subspace.
    start = 0
    for group in groups:
        block = features[start:start+len(group)]
        block[:] = .38 * block + .62 * block.mean(axis=0)
        start += len(group)
    values, basis = np.linalg.eigh(features.T @ features)
    basis = basis[:, -DIM:]
    basis *= np.sign(basis[np.argmax(abs(basis), axis=0), np.arange(DIM)])
    projected = unit((features @ basis) / (values[-DIM:] ** .22))
    rows = np.clip(np.rint(projected * 88), -31, 31).astype(int)
    assert len(rows) == len(words) and np.isfinite(projected).all()
    output = [json.dumps([word, "".join(ALPHABET[v+31] for v in row)], ensure_ascii=False)
              for word, row in zip(words, rows)]
    args.output.write_text("[\n"+",\n".join(output)+"\n]\n", encoding="utf8")
    print(len(groups), "topics", len(rows), "lexemes", DIM, "dimensions",
          "PCA variance", round(float(values[-DIM:].sum() / values.sum()), 4))


if __name__ == "__main__":
    main()
