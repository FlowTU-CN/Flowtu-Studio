"""Local CPU inference for the five official ChordFormer checkpoints."""
import ast
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path


def prepare_architecture(model_dir):
    """Keep the pinned author's network definitions, omitting CUDA setup and training I/O."""
    model_dir = Path(model_dir)
    source = (model_dir / "confor_head16.py").read_text(encoding="utf8")
    classes = {"ReweightedLoss", "_ConvolutionModule", "_FeedForwardModule", "ConformerLayer",
               "ChordConformer", "ChordNet"}
    constants = {"SHIFT_HIGH", "SHIFT_STEP", "SPEC_DIM", "chord_limit"}
    selected = {}
    for node in ast.parse(source).body:
        if isinstance(node, ast.ClassDef) and node.name in classes:
            selected[node.name] = ast.get_source_segment(source, node)
        elif isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name):
            name = node.targets[0].id
            if name in constants:
                selected[name] = ast.get_source_segment(source, node)
    if selected.keys() != classes | constants:
        raise ValueError("ChordFormer 源码与指定模型版本不符。")
    imports = (
        "# Generated locally from the pinned ChordFormer confor_head16.py.\n"
        "from typing import Optional\n"
        "import torch\nimport torch.nn as nn\nimport torch.nn.functional as F\n"
        "from lv_chordia.complex_chord import ChordTypeLimit\n"
        "from lv_chordia.mir.nn.network import NetworkBehavior\n"
    )
    (model_dir / "flowtu_network.py").write_text(imports + "\n\n".join(selected.values()) + "\n",
                                                encoding="utf8")


class ChordFormerFull:
    def __init__(self, model_dir):
        import torch
        from lv_chordia.extractors.xhmm_ismir import XHMMDecoder

        model_dir = Path(model_dir)
        network = model_dir / "flowtu_network.py"
        if not network.is_file():
            raise RuntimeError("本机缺少 ChordFormer Full 模型，请重新运行 Studio 和声分析安装程序。")
        spec = spec_from_file_location("flowtu_chordformer_network", network)
        module = module_from_spec(spec)
        spec.loader.exec_module(module)
        self.models = []
        for fold in range(5):
            path = model_dir / "cache_data" / f"chordformer_head16(1.0,1.0)_s{fold}.best.sdict"
            state = torch.load(path, map_location="cpu", weights_only=True)
            model = module.ChordNet(None)
            model.load_state_dict(state["net"], strict=True)
            self.models.append(model.eval())
            del state
        self.decoder = XHMMDecoder(template_file=str(model_dir / "data" / "full_chord_list.txt"),
                                   use_extended=True)

    def recognize(self, wav):
        import librosa
        import numpy as np
        import torch
        from lv_chordia.extractors.cqt import CQTV2
        from lv_chordia.mir import DataEntry, io
        from lv_chordia.settings import DEFAULT_HOP_LENGTH, DEFAULT_SR

        entry = DataEntry()
        entry.prop.set("sr", DEFAULT_SR)
        entry.prop.set("hop_length", DEFAULT_HOP_LENGTH)
        entry.append_file(str(wav), io.MusicIO, "music")
        entry.append_extractor(CQTV2, "cqt")
        # ChordFormer was trained on peak-relative dB, unlike the original LV-Chordia network.
        features = torch.from_numpy(librosa.amplitude_to_db(entry.cqt, ref=np.max))
        predictions = [model.inference(features) for model in self.models]
        heads = [np.mean(folds, axis=0) for folds in zip(*predictions)]
        return self.decoder.decode_to_chordlab(entry, heads, use_layer_decode=False)
