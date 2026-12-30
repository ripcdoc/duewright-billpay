import logoWithTagline from '../../assets/brand/logo/duewright-tagline.svg';
import mascot from '../../assets/brand/mascot/dewey-hoot.webp';
import logo from '../../assets/brand/logo/duewright-full.svg';
import logoOnDark from '../../assets/brand/logo/duewright-white.svg';
import makerMark from '../../assets/brand/logo/nobull-mark.png';
import makerMarkOnDark from '../../assets/brand/logo/nobull-mark-on-dark.png';

/**
 * The product's name, taglines, colors and logo paths for the app's screens.
 * The files in public/ and index.html load before the app does, so they repeat the name and colors.
 */
export const branding = {
  fullName: 'Duewright Billpay',
  shortName: 'Duewright',
  tagline: "You pay what's due. It sees what's coming.",
  shortTagline: "Pay what's due. See what's coming.",
  /** Only on the sign-in and About screens, small and quiet, centered at the bottom. */
  credit: 'by NoBull IT Solutions',
  /** The bull's head beside the credit. The dark one stands on a pale tile, or its navy would be lost. */
  creditLogo: { onLight: makerMark, onDark: makerMarkOnDark },
  /** People who use Duewright over a network must be able to find its source. A changed version must point to its own. */
  source: 'https://github.com/ripcdoc/duewright-billpay',
  colors: {
    plum: '#4A2E4F',
    /** Accent only. Never text on a light background. */
    gold: '#EFAF45',
    warmWhite: '#F9F5F0',
  },
  logo: { withTagline: logoWithTagline, full: logo, onDark: logoOnDark },
  /** Dewey Hoot. Sign-in page, welcome card and empty screens only, never with overdue bills, shortfalls or errors. */
  mascot: {
    image: mascot,
    alt: 'Dewey Hoot, an owl in round glasses, a hat and a plum uniform, saluting.',
  },
} as const;
