import { LegalPage } from '../../../components/legal-page';

export const metadata = { title: 'Privacy policy · Newvora' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy" updated="26 December 2026">
      <p>
        This policy explains what Newvora collects, why, and the choices you
        have. It follows India&rsquo;s Digital Personal Data Protection Act,
        2023.
      </p>
      <h2>What we collect</h2>
      <ul>
        <li>Your name, email and phone number when you sign up.</li>
        <li>Your shop&rsquo;s name, city and business details.</li>
        <li>
          What you put into the app: bills, bill photos, items, stock,
          customers, staff and payments.
        </li>
        <li>Basic sign-in and usage records that keep the service safe.</li>
      </ul>
      <h2>Why we use it</h2>
      <p>
        Only to run the service for your shop, keep it secure, send you receipts
        and notices, and answer your questions. We do not sell your data or use
        it for advertising.
      </p>
      <h2>Who processes it</h2>
      <ul>
        <li>
          Amazon Web Services (India) for sign-in, files and AI bill reading.
        </li>
        <li>Neon and Vercel for the database and the app.</li>
        <li>
          Razorpay for payments. We never see or store your card or bank
          details.
        </li>
      </ul>
      <h2>Your customers&rsquo; details</h2>
      <p>
        When you record a customer&rsquo;s name or phone, you collect it and we
        process it for you. Each shop&rsquo;s data stays separate from every
        other shop.
      </p>
      <h2>Your choices</h2>
      <p>
        You can see, correct or download your data, or ask us to delete your
        account. Email us and we will reply within 30 days.
      </p>
      <h2>Security</h2>
      <p>
        Data is encrypted in transit, each shop is walled off at the database
        level, and access is limited to the people you add.
      </p>
    </LegalPage>
  );
}
