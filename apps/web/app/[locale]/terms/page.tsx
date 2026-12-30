import { LegalPage } from '../../../components/legal-page';

export const metadata = { title: 'Terms of service · Newvora' };

export default function Terms() {
  return (
    <LegalPage title="Terms of service" updated="30 December 2026">
      <p>
        These terms are an agreement between Newvora, an MSME based in New
        Delhi, India (&ldquo;we&rdquo;), and the business that signs up
        (&ldquo;you&rdquo;). You agree to them when you tick the box before
        paying for a plan.
      </p>
      <h2>1. The service</h2>
      <p>
        Newvora gives your business software to read purchase bills, print
        labels, bill at the counter, keep stock, run a shop website and keep ERP
        books. Which tools are switched on depends on your plan or trial.
      </p>
      <h2>2. Your account and your shop</h2>
      <p>
        Each shop is a separate account. Its data is visible only to people you
        add to that shop. You are responsible for who you add and for keeping
        your sign-in safe.
      </p>
      <h2>3. Plans and payment</h2>
      <p>
        Plans are billed monthly in advance through Razorpay, except one-time
        setup work. The price shown on the Plans page before you pay is the
        price you are charged. Newvora is not registered for GST today, so no
        GST is added; if that changes we will show the new price before your
        next payment.
      </p>
      <h2>4. Free trial and support</h2>
      <p>
        Every new shop gets a 14-day free trial of all plan tools, with free
        help setting up. When it ends, tools that need a plan pause until you
        choose one. Your data is kept. Optional setup work (sticker setup, stock
        import, staff training) is quoted separately before you agree to it.
      </p>
      <h2>5. Reminders, pausing and resuming</h2>
      <p>
        We remind you in Plan and billing before your trial ends, before each
        autopay charge, before a cash or bank plan runs out and when a payment
        fails. A failed payment keeps your tools on for 7 more days while it is
        retried. The shop owner can pause an autopay plan from Plan and billing
        for 7 to 90 days, up to 90 days in any 12 months. Nothing is charged
        while paused; tools stay on until the end of the period already paid,
        your data is kept, and the plan resumes by itself on the chosen date or
        earlier when you press Resume.
      </p>
      <h2>6. Your data</h2>
      <p>
        Your bills, items, customers and records belong to you. We use them only
        to run the service for you, as described in the Privacy policy. You can
        ask for a copy of your data at any time.
      </p>
      <h2>7. AI features</h2>
      <p>
        Some tools use AI to read bill photos and write summaries. AI can make
        mistakes, so please check what it fills in before you save or print.
      </p>
      <h2>8. Fair use</h2>
      <p>
        Please do not use the service for anything unlawful, or try to reach
        another shop&rsquo;s data, overload the service or copy the software.
      </p>
      <h2>9. Changes and stopping</h2>
      <p>
        You can cancel at any time; see the Refund policy. We may change these
        terms; the new date shows at the top and applies from your next payment.
      </p>
      <h2>10. Liability</h2>
      <p>
        We work to keep the service available and correct, but we cannot promise
        it will never be interrupted. Our total liability for any claim is
        limited to the amount you paid us in the three months before the claim.
      </p>
      <h2>11. Law</h2>
      <p>
        These terms follow the laws of India. Courts in New Delhi decide
        disputes.
      </p>
    </LegalPage>
  );
}
