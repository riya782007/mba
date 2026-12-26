import { LegalPage } from '../../../components/legal-page';

export const metadata = { title: 'Refund and cancellation policy · Newvora' };

export default function Refunds() {
  return (
    <LegalPage
      title="Refund and cancellation policy"
      updated="26 December 2026"
    >
      <h2>Cancelling a plan</h2>
      <p>
        You can cancel a monthly plan at any time by calling or emailing us.
        Your tools stay on until the end of the month you have paid for, and you
        are not charged again.
      </p>
      <h2>Refunds</h2>
      <ul>
        <li>
          Monthly plans are not refunded for part of a month, because the tools
          are on from the day you pay.
        </li>
        <li>
          If you were charged twice or charged by mistake, we refund the extra
          amount in full.
        </li>
        <li>
          One-time setup work is refundable in full until the work starts.
        </li>
      </ul>
      <h2>How refunds reach you</h2>
      <p>
        Refunds go back to the card, UPI or bank account you paid from, usually
        within 5 to 7 working days after we approve them.
      </p>
      <h2>Delivery</h2>
      <p>
        Newvora is software used online. Nothing is shipped; your tools switch
        on as soon as the payment goes through.
      </p>
    </LegalPage>
  );
}
