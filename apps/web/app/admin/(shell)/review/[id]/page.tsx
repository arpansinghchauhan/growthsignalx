import { ReviewScreen } from '../../../../../components/admin/review-screen';

export default async function AdminReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReviewScreen id={id} />;
}
