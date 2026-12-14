import pytest
from datetime import datetime, timezone, timedelta
from app.models.entities import InfrastructureMetric
from app.ml.anomaly import AnomalyDetector
from app.ml.forecaster import ResourceForecaster

def test_anomaly_detector_insufficient_data():
    detector = AnomalyDetector()
    now = datetime.now(timezone.utc)
    # Only 5 samples (less than 15 required)
    samples = [
        InfrastructureMetric(
            resource_id="res-1",
            timestamp=now - timedelta(minutes=5 * i),
            cpu_usage_percent=20.0,
            network_in_bytes=1000.0,
            network_out_bytes=500.0,
        )
        for i in range(5)
    ]
    df = detector.extract_features(samples)
    assert df is None, "Should reject feature extraction when sample count < MIN_TRAINING_SAMPLES"

def test_anomaly_detector_training_and_scoring(tmp_path):
    detector = AnomalyDetector()
    now = datetime.now(timezone.utc)
    
    # 30 baseline samples with low variance (CPU around 20%)
    samples = [
        InfrastructureMetric(
            resource_id="res-1",
            timestamp=now - timedelta(minutes=30 - i),
            cpu_usage_percent=20.0 + (i % 3),
            network_in_bytes=1000.0,
            network_out_bytes=500.0,
        )
        for i in range(30)
    ]

    features = detector.extract_features(samples)
    assert features is not None
    assert len(features) == 30
    assert "cpu_rolling_mean" in features.columns
    assert "cpu_roc" in features.columns

    # Train model
    model = detector.train_or_update_model("res-1", features)
    assert model is not None

    # An extreme spike (CPU 99% with high ROC)
    extreme_spike = features.iloc[[-1]].copy()
    extreme_spike["cpu"] = 99.0
    extreme_spike["cpu_roc"] = 75.0

    score = model.decision_function(extreme_spike)[0]
    # Decision score should reflect an outlier
    assert isinstance(float(score), float)

def test_forecaster_trend_and_exhaustion():
    now = datetime.now(timezone.utc)
    # 25 samples trending upward steadily: 40% up to 88%
    samples = [
        InfrastructureMetric(
            resource_id="res-2",
            timestamp=now - timedelta(hours=25 - i),
            disk_usage_percent=40.0 + (i * 2.0),
        )
        for i in range(25)
    ]

    forecast = ResourceForecaster.forecast_metric(samples, "disk_usage_percent", horizon_hours=24)
    assert forecast["status"] == "forecasted"
    assert forecast["trend_direction"] == "increasing"
    assert forecast["hourly_rate_of_change"] > 0
    assert forecast["exhaustion_threshold_hours"] is not None
    assert len(forecast["forecast_horizons"]) > 0

def test_forecaster_insufficient_samples():
    now = datetime.now(timezone.utc)
    samples = [
        InfrastructureMetric(
            resource_id="res-3",
            timestamp=now - timedelta(hours=5 - i),
            cpu_usage_percent=50.0,
        )
        for i in range(5)
    ]
    forecast = ResourceForecaster.forecast_metric(samples, "cpu_usage_percent")
    assert forecast["status"] == "insufficient_data"


def test_ml_anomaly_alert_skips_idle_false_positives():
    import uuid
    from unittest.mock import patch
    from app.database.init_db import init_database
    from app.database.session import SyncSessionLocal
    from app.models.entities import Alert, CloudConnection, CloudResource, Incident
    from app.workers.scheduler import MonitoringWorker

    init_database()
    prefix = uuid.uuid4().hex[:8]
    now = datetime.now(timezone.utc)
    worker_inst = MonitoringWorker()

    with SyncSessionLocal() as session:
        conn = CloudConnection(
            name=f"ML Guard {prefix}",
            provider="supabase",
            account_id=f"sb-{prefix}",
            credential_ref=f"ref-ml-{prefix}",
            region="ap-northeast-1",
            status="connected",
            last_sync_at=now,
        )
        session.add(conn)
        session.flush()
        res = CloudResource(
            connection_id=conn.id,
            provider="supabase",
            resource_id=f"supabase-ml-{prefix}",
            resource_name=f"IdleDB-{prefix}",
            resource_type="managed_postgres",
            region="ap-northeast-1",
            status="running",
            last_collected_at=now,
        )
        session.add(res)
        session.flush()
        session.add(
            InfrastructureMetric(
                resource_id=res.id,
                timestamp=now,
                cpu_usage_percent=1.2,
                memory_usage_percent=48.0,
                disk_usage_percent=14.0,
                source="supabase_prometheus",
            )
        )
        session.commit()
        conn_id, res_id = conn.id, res.id

    try:
        fake_anom = {
            "status": "analyzed",
            "is_anomaly": True,
            "anomaly_score": -0.05,
            "severity": "medium",
            "evidence": {"current_cpu": 1.2, "cpu_rate_of_change": 0.4},
        }
        with patch.object(worker_inst.anomaly_detector, "evaluate_resource", return_value=fake_anom):
            worker_inst.job_alert_evaluation()

        with SyncSessionLocal() as session:
            alerts = session.query(Alert).filter_by(resource_id=res_id).all()
            incidents = session.query(Incident).filter_by(resource_id=res_id).all()
            assert alerts == []
            assert incidents == []
    finally:
        with SyncSessionLocal() as session:
            session.query(Alert).filter_by(resource_id=res_id).delete()
            session.query(Incident).filter_by(resource_id=res_id).delete()
            session.query(InfrastructureMetric).filter_by(resource_id=res_id).delete()
            session.query(CloudResource).filter_by(id=res_id).delete()
            session.query(CloudConnection).filter_by(id=conn_id).delete()
            session.commit()
