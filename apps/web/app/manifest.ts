import type { MetadataRoute } from 'next';

// Lets people install Newvora as an app on a phone, tablet or computer.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Newvora',
    short_name: 'Newvora',
    description: 'Billing, stock, labels and your shop website in one app.',
    start_url: '/console?source=app',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#f4f2e7',
    theme_color: '#061a18',
    lang: 'en-IN',
    categories: ['business', 'productivity', 'shopping'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      {
        src: '/icons/maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      { name: 'Billing counter', url: '/erp?source=app' },
      { name: 'Labels', url: '/labels?source=app' },
    ],
  };
}
