// A sentence the founder has not decided yet. Rendered loudly on purpose, so
// it cannot go live unnoticed: every <Decide> must be replaced with real
// wording before the page is relied on. `grep -rn "<Decide" app` lists them.
export default function Decide({ children }) {
  return <mark className="bl-decide">[BUSINESS DECISION: {children}]</mark>;
}
