// FE-02: reopen one saved analysis run (HIST-03).
// A run whose dataset still exists opens in the dataset dashboard, the same
// view as the first analysis (/dashboard/:id?run=:runId). A run whose dataset
// was deleted, or a direct data batch, shows the saved summary here.
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import AnalysisSummary from '../components/AnalysisSummary.jsx';
import { getAnalysisRun } from '../services/analysisHistoryService';
import { ANALYSIS_HISTORY_PATH } from '../utils/analysisHistoryRoutes';
import { HistoryShell } from './AnalysisHistoryPage';
import './DashboardPage.css';
import './AnalysisHistoryPage.css';
import './AnalysisRunPage.css';

const formatDate = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric',
  hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

const label = (value) => String(value).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function RunFacts({ run }) {
  const correlation = run.request?.correlation || {};
  const facts = [
    ['Dataset', run.datasetName || (run.datasetId === null ? 'Direct data batch' : `Dataset #${run.datasetId}`)],
    ['Run time', formatDate.format(new Date(run.createdAt))],
    ['Streams', run.streams.map(label).join(', ')],
    ['Anomaly model', run.request?.model ? `${run.request.model.detector || 'isolationforest'} on ${label(run.modelMetric || run.request.model.metric)}` : null],
    ['Correlation', correlation.window_size ? `${correlation.method || 'pearson'}, window ${correlation.window_size}, step ${correlation.step_size}` : null],
    ['Readings analysed', run.processedItems],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '');

  return (
    <dl className="analysis-run__facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
      {run.datasetDeleted && (
        <div>
          <dt>Note</dt>
          <dd>This dataset has been deleted since the run.</dd>
        </div>
      )}
    </dl>
  );
}

export default function AnalysisRunPage() {
  const { runId } = useParams();
  const { search } = useLocation();
  const [state, setState] = useState({ loading: true, run: null, error: null });

  const load = useCallback((signal) => {
    setState({ loading: true, run: null, error: null });
    getAnalysisRun(runId, { signal })
      .then((run) => setState({ loading: false, run, error: null }))
      .catch((error) => {
        if (signal?.aborted) return;
        setState({ loading: false, run: null, error });
      });
  }, [runId]);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const backLink = (
    <Link className="analysis-history__link" to={{ pathname: ANALYSIS_HISTORY_PATH, search }}>
      ← Back to Analysis History
    </Link>
  );

  if (state.loading) {
    return (
      <HistoryShell title="Analysis run" description="Loading the saved run.">
        <div className="analysis-history__panel analysis-history__state" aria-live="polite">
          <p>Loading…</p>
          {backLink}
        </div>
      </HistoryShell>
    );
  }

  if (state.error) {
    const notFound = state.error.status === 404 || state.error.status === 400;
    return (
      <HistoryShell title="Analysis run" description="This saved run could not be opened.">
        <div className="analysis-history__panel analysis-history__state" role="alert">
          <h2>{notFound ? 'This run is no longer available' : 'Could not load this run'}</h2>
          {!notFound && (
            <button className="analysis-history__button" type="button" onClick={() => load()}>
              Try again
            </button>
          )}
          {backLink}
        </div>
      </HistoryShell>
    );
  }

  const { run } = state;
  if (run.datasetId !== null && !run.datasetDeleted) {
    return <Navigate replace to={`/dashboard/${run.datasetId}?run=${encodeURIComponent(run.id)}`} />;
  }

  return (
    <HistoryShell title="Analysis run" description="The dataset of this run is no longer available, so only the saved summary is shown.">
      <section className="analysis-history__panel analysis-run__panel">
        {backLink}
        <RunFacts run={run} />
      </section>
      <AnalysisSummary
        alerts={run.result.alerts}
        hasAnalysed
        summary={run.result.summary ?? null}
      />
    </HistoryShell>
  );
}
