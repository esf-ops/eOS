/** Phone demo only: says it's a demo, switches sides, and starts the made-up data over. */
export function DemoRibbon({ onReset }: { onReset: () => void }) {
  return (
    <aside className="demo-ribbon" aria-label="Demo">
      <strong>Demo</strong>
      <span>Made-up data</span>
      <a href="/staff/">Staff side</a>
      <button type="button" onClick={() => { if (window.confirm("Start the demo over? Everything you entered is cleared.")) onReset(); }}>Reset</button>
    </aside>
  );
}
