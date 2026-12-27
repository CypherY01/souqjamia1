import { AdminLoadingMark } from "../components/admin/AdminLoadingMark";
import { LoadingState } from "../components/ui/States";

export default function Loading() {
  return (
    <>
      <AdminLoadingMark />
      <LoadingState />
    </>
  );
}
