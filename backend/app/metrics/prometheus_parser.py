import json
import threading
from pathlib import Path
from typing import Dict, Optional, Tuple

from app.core.config import settings

_CPU_BASELINE_LOCK = threading.Lock()
# Maps resource_key -> (prev_idle_seconds, prev_total_seconds, last_cpu_percent)
_CPU_PREV_SAMPLE: Dict[str, Tuple[float, float, Optional[float]]] = {}
_CPU_BASELINE_LOADED = False


def _baseline_path() -> Path:
    return settings.DATA_DIR / "prom_cpu_baselines.json"


def _load_baselines_locked() -> None:
    global _CPU_BASELINE_LOADED
    if _CPU_BASELINE_LOADED:
        return
    _CPU_BASELINE_LOADED = True
    try:
        path = _baseline_path()
        if not path.exists():
            return
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            for k, v in raw.items():
                if isinstance(v, list) and len(v) >= 2:
                    last_pct = float(v[2]) if len(v) >= 3 and v[2] is not None else None
                    _CPU_PREV_SAMPLE[str(k)] = (float(v[0]), float(v[1]), last_pct)
    except Exception:
        pass


def _save_baselines_locked() -> None:
    try:
        path = _baseline_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        # Only persist real provider keys (skip ephemeral unit-test keys)
        payload = {
            k: [v[0], v[1], v[2]]
            for k, v in _CPU_PREV_SAMPLE.items()
            if not k.startswith("prom-test-")
        }
        path.write_text(json.dumps(payload), encoding="utf-8")
    except Exception:
        pass


def _extract_mountpoint(metric_part: str) -> str:
    marker = 'mountpoint="'
    if marker not in metric_part:
        return ""
    rest = metric_part.split(marker, 1)[1]
    return rest.split('"', 1)[0]


def _extract_label(metric_part: str, label: str) -> str:
    marker = f'{label}="'
    if marker not in metric_part:
        return ""
    rest = metric_part.split(marker, 1)[1]
    return rest.split('"', 1)[0]


def parse_prometheus_node_metrics(
    text_payload: str,
    cache_key: Optional[str] = None,
) -> Dict[str, Optional[float]]:
    """
    Parse Prometheus node_exporter / Linux host metrics into normalized percentages and bytes.
    Never fabricates missing values: unavailable fields remain None.
    """
    cpu_by_mode: Dict[str, float] = {}
    mem_total: Optional[float] = None
    mem_available: Optional[float] = None
    mem_free: Optional[float] = None
    mem_buffers: float = 0.0
    mem_cached: float = 0.0

    disk_sizes: Dict[str, float] = {}
    disk_avail: Dict[str, float] = {}
    net_rx_total: Optional[float] = None
    net_tx_total: Optional[float] = None
    disk_read_total: Optional[float] = None
    disk_write_total: Optional[float] = None

    for raw_line in text_payload.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue

        parts = line.split()
        if len(parts) < 2:
            continue

        metric_part, val_part = parts[0], parts[1]
        try:
            val = float(val_part)
        except ValueError:
            continue

        m_name = metric_part.split("{", 1)[0]

        if m_name == "node_cpu_seconds_total":
            mode = _extract_label(metric_part, "mode") or "other"
            cpu_by_mode[mode] = cpu_by_mode.get(mode, 0.0) + val
        elif m_name == "node_memory_MemTotal_bytes":
            mem_total = val
        elif m_name == "node_memory_MemAvailable_bytes":
            mem_available = val
        elif m_name == "node_memory_MemFree_bytes":
            mem_free = val
        elif m_name == "node_memory_Buffers_bytes":
            mem_buffers = val
        elif m_name == "node_memory_Cached_bytes":
            mem_cached = val
        elif m_name == "node_filesystem_size_bytes":
            fstype = _extract_label(metric_part, "fstype")
            mp = _extract_mountpoint(metric_part)
            if fstype not in ("tmpfs", "devtmpfs", "squashfs", "overlay") and mp:
                disk_sizes[mp] = val
        elif m_name in ("node_filesystem_avail_bytes", "node_filesystem_free_bytes"):
            fstype = _extract_label(metric_part, "fstype")
            mp = _extract_mountpoint(metric_part)
            if fstype not in ("tmpfs", "devtmpfs", "squashfs", "overlay") and mp:
                # Prefer avail_bytes over free_bytes if both exist
                if m_name == "node_filesystem_avail_bytes" or mp not in disk_avail:
                    disk_avail[mp] = val
        elif m_name == "node_network_receive_bytes_total":
            dev = _extract_label(metric_part, "device")
            if dev and dev != "lo":
                net_rx_total = (net_rx_total or 0.0) + val
        elif m_name == "node_network_transmit_bytes_total":
            dev = _extract_label(metric_part, "device")
            if dev and dev != "lo":
                net_tx_total = (net_tx_total or 0.0) + val
        elif m_name == "node_disk_read_bytes_total":
            disk_read_total = (disk_read_total or 0.0) + val
        elif m_name == "node_disk_written_bytes_total":
            disk_write_total = (disk_write_total or 0.0) + val

    # 1. CPU Utilization %
    cpu_percent: Optional[float] = None
    if cpu_by_mode:
        total_cpu = sum(cpu_by_mode.values())
        idle_cpu = cpu_by_mode.get("idle", 0.0)
        if total_cpu > 0:
            computed: Optional[float] = None
            if cache_key:
                with _CPU_BASELINE_LOCK:
                    _load_baselines_locked()
                    prev = _CPU_PREV_SAMPLE.get(cache_key)
                    if prev is not None:
                        d_total = total_cpu - prev[1]
                        d_idle = idle_cpu - prev[0]
                        if d_total > 0.01 and d_idle >= 0:
                            computed = max(0.0, min(100.0, ((d_total - d_idle) / d_total) * 100.0))
                            _CPU_PREV_SAMPLE[cache_key] = (idle_cpu, total_cpu, round(computed, 2))
                            _save_baselines_locked()
                        elif abs(d_total) <= 0.01 and prev[2] is not None:
                            # Identical cached Prometheus snapshot within scrape TTL: keep last interval %
                            computed = prev[2]
                        else:
                            # Counter reset (host reboot): re-seed baseline
                            computed = max(0.0, min(100.0, ((total_cpu - idle_cpu) / total_cpu) * 100.0))
                            _CPU_PREV_SAMPLE[cache_key] = (idle_cpu, total_cpu, round(computed, 2))
                            _save_baselines_locked()
                    else:
                        computed = max(0.0, min(100.0, ((total_cpu - idle_cpu) / total_cpu) * 100.0))
                        _CPU_PREV_SAMPLE[cache_key] = (idle_cpu, total_cpu, round(computed, 2))
                        _save_baselines_locked()

            if computed is None:
                computed = max(0.0, min(100.0, ((total_cpu - idle_cpu) / total_cpu) * 100.0))
            cpu_percent = round(computed, 2)

    # 2. Memory Utilization %
    memory_percent: Optional[float] = None
    if mem_total and mem_total > 0:
        avail = mem_available
        if avail is None and mem_free is not None:
            avail = mem_free + mem_buffers + mem_cached
        if avail is not None:
            used_mem = max(0.0, mem_total - avail)
            memory_percent = round(max(0.0, min(100.0, (used_mem / mem_total) * 100.0)), 2)

    # 3. Disk Utilization %
    disk_percent: Optional[float] = None
    for preferred_mp in ("/data", "/"):
        if preferred_mp in disk_sizes and preferred_mp in disk_avail and disk_sizes[preferred_mp] > 0:
            used_disk = max(0.0, disk_sizes[preferred_mp] - disk_avail[preferred_mp])
            disk_percent = round(max(0.0, min(100.0, (used_disk / disk_sizes[preferred_mp]) * 100.0)), 2)
            break
    if disk_percent is None and disk_sizes:
        total_sz = sum(disk_sizes.get(mp, 0.0) for mp in disk_avail if mp in disk_sizes)
        total_av = sum(disk_avail.get(mp, 0.0) for mp in disk_avail if mp in disk_sizes)
        if total_sz > 0:
            disk_percent = round(max(0.0, min(100.0, ((total_sz - total_av) / total_sz) * 100.0)), 2)

    return {
        "cpu_percent": cpu_percent,
        "memory_percent": memory_percent,
        "disk_percent": disk_percent,
        "network_rx_bytes": net_rx_total,
        "network_tx_bytes": net_tx_total,
        "disk_read_bytes": disk_read_total,
        "disk_write_bytes": disk_write_total,
    }
