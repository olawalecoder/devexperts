import Link from "next/link";

import ROUTES from "@/constants/routes";

export default function QuestionNotFound() {
  return (
    <section className="text-dark200_light900 space-y-4">
      <h1 className="h2-bold">Question not found</h1>
      <p>This question doesn&apos;t exist or has been removed.</p>
      <Link className="primary-text-gradient" href={ROUTES.HOME}>Browse questions</Link>
    </section>
  );
}
