
import { useState } from "react";
import "./AnalysisHistory.css";

const formatDate = (value) => {
  if (!value) return "Date unavailable";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Date unavailable";
  }

  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const formatStatus = (status) => {
  const labels = {
    success: "Successful",
    partial: "Partially completed",
    failed: "Failed",
  };

  return labels[status] || status || "Unknown";
};

const getProblemSummary = (run) => {
  const alerts = Array.isArray(run.alerts) ? run.alerts : [];

  if (alerts.length === 0) {
    return "No issues were detected in this analysis.";
  }

  const types = [...new Set(
    alerts.map((alert) => alert.alert_type).filter(Boolean)
  )];

  const descriptions = types.map((type) => {
    if (type === "POINTWISE_ANOMALY") {
      return "Pointwise anomalies";
    }

    if (type === "CORRELATION_CHANGE") {
      return "Sensor relationship changes";
    }

    return type.replace(/_/g, " ").toLowerCase();
  });

  return `Detected ${alerts.length} issue(s): ${descriptions.join(", ")}.`;
};

const AnalysisHistory = ({
  history = [],
  loading = false,
  error = null,
  pagination = {},
  onPageChange,
}) => {
  const [expandedRun, setExpandedRun] = useState(null);

  const limit = pagination.limit || 20;
  const offset = pagination.offset || 0;
  const total = pagination.total || 0;
  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <section className="analysis-history-panel">
      <div className="analysis-history-header">
        <div>
          <h3 className="analysis-history-title">
            Analysis History
          </h3>
          <p className="analysis-history-description">
            Review previously saved analysis runs and their detected issues.
          </p>
        </div>

        {total > 0 && (
          <span className="analysis-history-count">
            {total} saved run(s)
          </span>
        )}
      </div>

      {loading && (
        <div className="analysis-history-state" aria-live="polite">
          Loading analysis history...
        </div>
      )}

      {!loading && error && (
        <div className="analysis-history-state analysis-history-error" role="alert">
          Unable to load analysis history: {error}
        </div>
      )}

      {!loading && !error && history.length === 0 && (
        <div className="analysis-history-state">
          No saved analysis runs yet. Run an analysis to start building your history.
        </div>
      )}

      {!loading && !error && history.length > 0 && (
        <>
          <div className="analysis-history-list">
            {history.map((run) => (
              <article className="analysis-history-card" key={run.id}>
                <div className="analysis-history-card-header">
                  <div>
                    <h4>{formatDate(run.generated_at || run.created_at)}</h4>
                    <span className={`analysis-history-status status-${run.status}`}>
                      {formatStatus(run.status)}
                    </span>
                  </div>

                  <button
                    type="button"
                    className="analysis-history-toggle"
                    onClick={() =>
                      setExpandedRun(
                        expandedRun === run.id ? null : run.id
                      )
                    }
                    aria-expanded={expandedRun === run.id}
                  >
                    {expandedRun === run.id ? "Hide details" : "View details"}
                  </button>
                </div>

                <div className="analysis-history-metrics">
                  <div>
                    <strong>{run.processed_items ?? 0}</strong>
                    <span>Readings analysed</span>
                  </div>

                  <div>
                    <strong>{run.alert_count ?? 0}</strong>
                    <span>Issues detected</span>
                  </div>
                </div>

                <p className="analysis-history-summary">
                  {getProblemSummary(run)}
                </p>

                {expandedRun === run.id && (
                  <div className="analysis-history-details">
                    <h5>Analysis details</h5>

                    {run.summary && (
                      <pre>
                        {JSON.stringify(run.summary, null, 2)}
                      </pre>
                    )}

                    <h5>Detected issues</h5>

                    {run.alerts?.length > 0 ? (
                      <ul>
                        {run.alerts.map((alert, index) => (
                          <li key={alert.alert_id || index}>
                            <strong>
                              {alert.alert_type?.replace(/_/g, " ") ||
                                "Analysis alert"}
                            </strong>
                            <p>
                              {alert.message || "No additional description available."}
                            </p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>No issues were detected.</p>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>

          <div className="analysis-history-pagination">
            <button
              type="button"
              disabled={offset === 0}
              onClick={() => onPageChange?.(Math.max(0, offset - limit))}
            >
              Previous
            </button>

            <span>
              Page {currentPage} of {totalPages}
            </span>

            <button
              type="button"
              disabled={offset + limit >= total}
              onClick={() => onPageChange?.(offset + limit)}
            >
              Next
            </button>
          </div>
        </>
      )}
    </section>
  );
};

export default AnalysisHistory;

