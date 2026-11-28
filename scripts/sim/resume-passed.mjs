// #1110: a full native run that fails on one flow used to be repeated in full (about 65 minutes for 27 flows).
// With the explicit --resume-passed option, flows that already passed in the failed run for the SAME source,
// native app, public config, backend, simulator, fixture and recording choice are carried forward verbatim
// (their evidence directory is copied) and only the remaining flows run. Each carried flow keeps its own
// identity/hash artifacts, so final validation still checks them; the carry is also recorded in the report.
const SAME = ['simulator', 'appHash', 'configHash', 'jsHash', 'inputHash', 'backendDeployment', 'fixture', 'evidenceMode'];

export function carriedFlows(previous, current, flowSources) {
  if (!previous || previous.result === 'pass' || previous.result === 'awaiting-walkthrough' || !Array.isArray(previous.flows)) return [];
  if (previous.evidenceMode !== 'final-candidate') return [];
  for (const key of SAME) if (previous[key] === undefined || previous[key] !== current[key]) return [];
  if (Boolean(previous.videoRequested) !== Boolean(current.videoRequested)) return [];
  const wanted = new Map(flowSources.map(flow => [flow.name, flow]));
  const seen = new Set();
  const carried = [];
  for (const flow of previous.flows) {
    const source = wanted.get(flow.name);
    if (!source || seen.has(flow.name) || flow.sourceHash !== source.sourceHash) continue;
    if (!flow.commands || !flow.identity || !flow.screenshot || !flow.captureReceipt) continue;
    seen.add(flow.name);
    carried.push(flow);
  }
  return carried;
}
