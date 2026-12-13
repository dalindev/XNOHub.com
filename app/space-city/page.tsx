import WorldAtlas from '@/components/world-atlas';

export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  const query = await searchParams;
  return <WorldAtlas initialView={typeof query.view === 'string' ? query.view : undefined} />;
}
