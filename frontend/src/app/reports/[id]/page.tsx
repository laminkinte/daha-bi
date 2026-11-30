import ReportEditor from "./ReportEditor";

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ReportEditor id={Number(id)} />;
}
