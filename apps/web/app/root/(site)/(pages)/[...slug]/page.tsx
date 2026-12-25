import { notFound } from "next/navigation";

// any address the public site doesn't have, so its 404 keeps the site header
export default function UnknownPublicPage() {
  notFound();
}
