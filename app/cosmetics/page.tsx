import type { Metadata } from 'next';
import { CosmeticsView } from '@/components/cosmetics-view';

export const metadata: Metadata = {
  title: 'Cosmetic collection | Buzzillion',
  description: 'Explore Buzzillion cosmetics, preview your next look, and equip your earned rewards.',
};

export default function Page() {
  return <CosmeticsView />;
}
