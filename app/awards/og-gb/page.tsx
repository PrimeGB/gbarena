import { redirect } from "next/navigation";

export default function LegacyClaimRedirect() {
  redirect("/awards/gb-og");
}
