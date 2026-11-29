import type { Metadata } from 'next';
import { SeasonDashboard } from '@/components/season-dashboard';

export const metadata: Metadata = { title: 'Seasons — Buzzillion' };

export default function SeasonPage() { return <SeasonDashboard />; }
