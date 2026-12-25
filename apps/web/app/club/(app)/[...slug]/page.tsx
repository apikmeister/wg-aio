import { notFound } from "next/navigation";

// any address WG Club doesn't have, so its 404 keeps the header and tabs
export default function UnknownClubPage() {
  notFound();
}
