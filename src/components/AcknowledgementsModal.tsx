import { BookOpen, ExternalLink, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
}

interface AckItem {
  name: string;
  href?: string;
  badge?: string;
  description: string;
}

const REFERENCES: AckItem[] = [
  {
    name: 'wilcox101-maker/ISDT-608PD-ESP32-HMI',
    href: 'https://github.com/wilcox101-maker/ISDT-608PD-ESP32-HMI',
    badge: 'Reference',
    description:
      'ESP32 HMI project that inspired the 608PD telemetry display and served as a reference for the BLE workflow.',
  },
  {
    name: 'isdt-link (Rust BLE library)',
    href: 'https://gitea.augustin64.fr/claude/isdt-link',
    badge: 'Protocol',
    description:
      'Reverse-engineered from com.isdt.isdlink and verified on hardware, documenting the exact 608PD 0x31 0xE5 real-time frame and AF01 command set.',
  },
  {
    name: 'ISDT 608PD & ISDT Link (com.isdt.isdlink)',
    badge: 'Protocol',
    description:
      'BLE GATT service 0xAF00 (AF01/AF02), bind handshake, and 0xE4 → 0xE5 real-time telemetry framing verified against hardware.',
  },
  {
    name: 'W3C Web Bluetooth & IndexedDB APIs',
    href: 'https://webbluetoothcg.github.io/web-bluetooth/',
    badge: 'Web Standard',
    description:
      'Browser standards enabling direct BLE GATT communication and persistent offline session logging.',
  },
];

const LIBRARIES: AckItem[] = [
  {
    name: 'React & React DOM',
    href: 'https://react.dev/',
    badge: 'MIT',
    description: 'Declarative user interface framework.',
  },
  {
    name: 'Chart.js',
    href: 'https://www.chartjs.org/',
    badge: 'MIT',
    description: 'Interactive real-time charge, cell voltage, and internal resistance charts.',
  },
  {
    name: 'Lucide (lucide-react)',
    href: 'https://lucide.dev/',
    badge: 'ISC',
    description: 'Open-source SVG icon library.',
  },
  {
    name: 'Vite & @vitejs/plugin-react',
    href: 'https://vite.dev/',
    badge: 'MIT',
    description: 'Fast development server and production bundler.',
  },
  {
    name: 'vite-plugin-pwa & Workbox',
    href: 'https://vite-pwa-org.netlify.app/',
    badge: 'MIT',
    description: 'Service worker caching and installable offline PWA support.',
  },
  {
    name: 'TypeScript & @types/web-bluetooth',
    href: 'https://www.typescriptlang.org/',
    badge: 'Apache-2.0 / MIT',
    description: 'Static typing and Web Bluetooth type definitions.',
  },
  {
    name: 'Vitest',
    href: 'https://vitest.dev/',
    badge: 'MIT',
    description: 'Unit testing framework for protocol encoders and decoders.',
  },
];

const TYPOGRAPHY: AckItem[] = [
  {
    name: 'Inter',
    href: 'https://rsms.me/inter/',
    badge: 'OFL-1.1',
    description: 'UI sans-serif typeface by Rasmus Andersson.',
  },
  {
    name: 'JetBrains Mono',
    href: 'https://www.jetbrains.com/lp/mono/',
    badge: 'OFL-1.1',
    description: 'Monospace typeface by JetBrains used for telemetry values and hex frames.',
  },
];

function AckList({ title, items }: { title: string; items: AckItem[] }) {
  return (
    <section className="ack-section">
      <h3 className="ack-section-title">{title}</h3>
      <ul className="ack-list">
        {items.map((item) => (
          <li key={item.name} className="ack-item">
            <div className="ack-item-head">
              {item.href ? (
                <a
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ack-link"
                >
                  <span>{item.name}</span>
                  <ExternalLink size={12} />
                </a>
              ) : (
                <span className="ack-name">{item.name}</span>
              )}
              {item.badge && <span className="ack-badge mono">{item.badge}</span>}
            </div>
            <p className="ack-desc">{item.description}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AcknowledgementsModal({ open, onClose }: Props) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card modal-card-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ack-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-header" style={{ marginBottom: 0 }}>
          <h2 id="ack-modal-title" className="card-title">
            <BookOpen size={15} className="c-cyan" />
            Acknowledgements &amp; References
          </h2>
          <button
            type="button"
            className="btn btn-icon btn-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <AckList title="References & Protocol" items={REFERENCES} />
        <AckList title="Open-Source Libraries & Tooling" items={LIBRARIES} />
        <AckList title="Typography" items={TYPOGRAPHY} />

        <p className="ack-disclaimer">
          Licensed under the MIT License — Copyright © 2026 Alex Gee.
          <br />
          ISDT is a trademark of Shenzhen ISD Technology Co., Ltd. This application is an
          independent, unofficial community project and is not affiliated with or endorsed by ISDT.
        </p>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
