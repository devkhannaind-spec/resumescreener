export default function ScoreBadge({ score }) {
  if (score === null || score === undefined) {
    return <span className="badge badge-neutral">—</span>;
  }
  let tone = 'badge-low';
  if (score >= 75) tone = 'badge-high';
  else if (score >= 50) tone = 'badge-mid';

  return <span className={`badge ${tone}`}>{score}</span>;
}
