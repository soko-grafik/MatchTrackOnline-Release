import type { Metadata } from 'next';

export async function generateMetadata(): Promise<Metadata> {
  let title = "MatchTrack - Livestream";
  let description = "Live-Übertragung direkt vom Spielfeldrand auf MatchTrack Online ansehen!";
  let imageUrl = "https://matchtrack.de/icon.png";

  if (process.env.NEXT_EXPORT !== 'true') {
  try {
    const backendUrl = process.env.BACKEND_INTERNAL_URL || "http://127.0.0.1:8000";
    const res = await fetch(`${backendUrl}/public/livestream`, {
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();

      // Titel: Custom Preview Title oder Stream-Titel
      if (data.preview_title && typeof data.preview_title === 'string' && data.preview_title.trim()) {
        title = data.preview_title.trim();
      } else if (data.title && typeof data.title === 'string' && data.title.trim()) {
        title = `${data.title.trim()} • MatchTrack Live`;
      }

      // Beschreibung: Custom Preview Description oder Standard
      if (data.preview_description && typeof data.preview_description === 'string' && data.preview_description.trim()) {
        description = data.preview_description.trim();
      } else if (data.title && typeof data.title === 'string' && data.title.trim()) {
        description = `Jetzt live: ${data.title.trim()} direkt vom Spielfeldrand auf MatchTrack Online ansehen!`;
      }

      // Vorschaubild: Custom Bild (WhatsApp/Social OG Image)
      if (data.preview_image && typeof data.preview_image === 'string' && data.preview_image.trim()) {
        const rawImg = data.preview_image.trim();
        if (rawImg.startsWith('http://') || rawImg.startsWith('https://')) {
          imageUrl = rawImg;
        } else {
          let clean = rawImg.replace(/^(\/)?backend\//, '').replace(/^\/+/, '');
          if (!clean.startsWith('uploads/')) {
            clean = `uploads/${clean}`;
          }
          imageUrl = `https://matchtrack.de/api/${clean}`;
        }
      }
    }
  } catch (err) {
    // Bei Build oder temporärer Backend-Unerreichbarkeit Fallback nutzen
  }
  }

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: 'https://matchtrack.de/live/',
      siteName: 'MatchTrack Online',
      images: [
        {
          url: imageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
      type: 'video.other',
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [imageUrl],
    },
  };
}

export default function LiveLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
