import os
import tempfile
from pathlib import Path

# Isolate pytest runs from the user's live data/cloudsentinel.db and langgraph.db
_TEST_TMP_DIR = Path(tempfile.mkdtemp(prefix="cloudsentinel_pytest_"))
os.environ["CLOUDSENTINEL_DATA_DIR"] = str(_TEST_TMP_DIR)
os.environ["CLOUDSENTINEL_DB_PATH"] = str(_TEST_TMP_DIR / "test_cloudsentinel.db")
os.environ["LANGGRAPH_DB_PATH"] = str(_TEST_TMP_DIR / "test_langgraph.db")
