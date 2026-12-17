import PlayerDetailClient from './PlayerDetailClient';

export function generateStaticParams() {
  return [{ id: 'placeholder' }];
}

export default function PlayerDetailPage() {
  return <PlayerDetailClient />;
}
