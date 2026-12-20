import { rpc } from "../../lib/db";
import OrderFlow from "../OrderFlow";

// The old order form, kept at /order as a fallback for a week or two after the customer app became the home page
// (2026-12-20). Nothing links here and it is not indexed. Delete this route once the app has settled.
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function Page() {
  let info = null;
  let loadError = null;

  try {
    info = await rpc("get_ordering_info");
  } catch (e) {
    loadError = e.message;
  }

  return <OrderFlow info={info} loadError={loadError} />;
}
