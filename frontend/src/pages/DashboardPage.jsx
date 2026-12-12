// pages/DashboardPage.jsx

import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import Dashboard from "../components/Dashboard";
import "./DashboardPage.css";

const DashboardPage = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const runId = searchParams.get("run");
  const [datasetName, setDatasetName] = useState(null);

  return (
    <main className="dashboard-page-shell">
      <section className="dashboard-page-hero">
        <div className="dashboard-page-badge">Sensor Dashboard</div>
        <h1>{datasetName || `Dataset ${id}`}</h1>
        <p>
          Explore time-series data, stream behaviour, correlations and summary
          insights in one structured view.
        </p>
      </section>

      <Dashboard datasetId={id} runId={runId} onDatasetName={setDatasetName} />
    </main>
  );
};

export default DashboardPage;