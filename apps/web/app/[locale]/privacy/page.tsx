import { LegalPage } from '../../../components/legal-page';

export const metadata = { title: 'Privacy policy · Newvora' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy" updated="29 December 2026">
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
          Amazon Web Services (India) for sign-in, files and the default AI
          reader.
        </li>
        <li>
          With the shop owner&rsquo;s permission, Google Gemini, DeepSeek,
          OpenAI, Groq or Meta Llama can process data outside India. Selected
          bill readers can receive bill images, amounts and draft rows. A backup
          reader receives the photo if the first reading fails. The dashboard
          has a separate selection for questions and topic names or summary
          figures and store codes. Provider terms vary, including training use
          on some free plans. Avoid personal details and use redacted bills.
          Owners can change these choices in Labels settings.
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
