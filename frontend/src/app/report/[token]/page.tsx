import PublicReportView from "./PublicReportView";

export default async function PublicReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PublicReportView token={token} />;
}
