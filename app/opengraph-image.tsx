import { ImageResponse } from 'next/og';

export const alt = 'Buzzillion, the unofficial Bee Swarm Simulator trivia game';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function SocialImage() {
  return new ImageResponse(
    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', width: '100%', height: '100%',
      padding: 90, background: '#11110e', color: '#fff8e6', border: '12px solid #f5c542' }}>
      <svg width="108" height="108" viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path d="m20 1.5 16 9.25v18.5l-16 9.25L4 29.25v-18.5L20 1.5Z" fill="#f5c542" />
        <path d="M12.5 15h15l-4 4h-7l-4-4Zm3.4 6h8.2l-4.1 5-4.1-5Z" fill="#171206" />
        <path d="m15.5 12.2 1.5 1.5m7.5-1.5L23 13.7" stroke="#171206" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
      <div style={{ fontSize: 108, fontWeight: 700, letterSpacing: -6, marginTop: 14 }}>Buzzillion</div>
      <div style={{ fontSize: 36, color: '#f5c542', marginTop: 12 }}>Unofficial Bee Swarm Simulator trivia</div>
    </div>, size,
  );
}
