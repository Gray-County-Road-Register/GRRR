"""Stage exact read-only #61 artifacts. No raw data in the public checkout."""
import hashlib
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PINS = json.loads((ROOT / "inputs.json").read_text())


def extract(data, pin, destination):
    if len(data) > 4_000_000 or hashlib.sha256(data).hexdigest() != pin["sha256"]:
        raise ValueError("Artifact digest or size differs from recorded evidence")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        if len(z.infolist()) > 150 or sum(i.file_size for i in z.infolist()) > 8_000_000:
            raise ValueError("Unexpected artifact contents")
        for info in z.infolist():
            if not re.fullmatch(r"(?:cdl-20\d\d/)?[\w-]+\.(?:npz|json)", info.filename):
                raise ValueError("Unexpected file in artifact")
            path = destination / info.filename
            path.parent.mkdir(exist_ok=True, parents=True)
            with path.open("xb") as output:
                output.write(z.read(info))


def stage(out):
    out = out.resolve()
    if out.is_relative_to(ROOT.parents[1]):
        raise ValueError("Use an empty staging destination outside the repository")
    out.mkdir(exist_ok=False)
    for batch in PINS["archives"]:
        for pin in [batch["plan"], *batch["years"].values()]:
            print("Reading pinned #61 artifact", pin["artifact"], flush=True)
            data = subprocess.check_output(["gh", "api",
                f"repos/Gray-County-Road-Register/GRRR/actions/artifacts/{pin['artifact']}/zip"],
                timeout=90)
            extract(data, pin, out / str(batch["run"]))


if __name__ == "__main__":
    stage(Path(sys.argv[1]))
