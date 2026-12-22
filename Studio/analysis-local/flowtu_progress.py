"""Optional phase markers for Studio. Worker results stay on stdout."""
import os
import sys


def report_stage(stage, *counts):
    if os.environ.get("FLOWTU_STREAM_STAGES") == "1":
        print("FLOWTU_STAGE", stage, *counts, file=sys.stderr, flush=True)
