import Link from "next/link";
import InfoPage from "../components/InfoPage";

export const metadata = { title: "Credit Terms - GameBattles" };

export default function CreditTermsPage() {
  return (
    <InfoPage title="Credit Terms" eyebrow="Credits" backHref="/tournaments" backLabel="Back to Tournaments">
      <p>
        By buying, receiving or using GameBattles credits you agree to these terms. If you do not agree, do not buy
        credits.
      </p>
      <h2>What credits are</h2>
      <ul>
        <li>Credits are a virtual item used only on GameBattles for tournament entry and similar features.</li>
        <li>Credits are a limited licence to use a feature, not property, money, a deposit or a security, and they earn no interest.</li>
        <li>Credits have no cash value, are not money, are not a deposit, and cannot be cashed out, sold or exchanged for money.</li>
        <li>Credits cannot be transferred between accounts or sold to other people.</li>
        <li>Tournament prizes paid in credits are a promotional reward, not winnings of money.</li>
      </ul>
      <h2>Purchases are final</h2>
      <ul>
        <li>All credit purchases are final and non-refundable once credits are added to your account, except where the law requires otherwise.</li>
        <li>Prices are in Canadian dollars (CAD). If you pay in another currency, PayPal converts it to CAD. You are responsible for any conversion fees or taxes.</li>
        <li>To buy credits, send a request from the Tournaments page. The Founder will message your GameBattles inbox with the PayPal email to pay.</li>
        <li>
          Payments are made through PayPal. For your protection, pay using PayPal&apos;s &quot;Goods and Services&quot; option so the
          purchase may be covered by PayPal&apos;s Purchase Protection. Friends &amp; Family (personal) payments are not covered by
          PayPal Purchase Protection and must not be used to pay for credits. Put your GameBattles username in the payment note.
        </li>
        <li>Credits are added after the Founder confirms your payment. If you paid and did not get credits, contact Support with your PayPal receipt.</li>
        <li>Credits can be used toward paid tournaments, including events with cash prizes.</li>
        <li>Never share your PayPal password or login details with anyone. GameBattles staff will never ask for them.</li>
      </ul>
      <h2>No chargebacks or disputes</h2>
      <ul>
        <li>You agree to contact GameBattles Support first about any problem with a purchase.</li>
        <li>
          Filing a chargeback, payment reversal or PayPal dispute for credits you received and used is a breach of these
          terms. We may remove any credits from your account, suspend or permanently ban your account, remove your prizes
          and team entries, and give the payment provider evidence of the purchase and your use of the credits.
        </li>
        <li>If a payment is reversed, the credits from that payment are removed and your balance may go to zero.</li>
      </ul>
      <h2>Entry fees and refunds</h2>
      <ul>
        <li>Entry fees paid in credits are refunded in credits if you withdraw before the tournament starts. They are not refunded after it starts.</li>
        <li>If we cancel a tournament, entry credits are returned to your account.</li>
        <li>Staff decisions about results, disqualifications and prize payouts are final.</li>
      </ul>
      <h2>Fair play and account safety</h2>
      <ul>
        <li>Cheating, boosting, fraud, using stolen payment methods or abusing credits will result in removal of credits and a ban.</li>
        <li>You are responsible for your account. We are not responsible for credits lost because someone else used your login.</li>
      </ul>
      <h2>Age</h2>
      <p>You must be 18 or older to buy credits. Purchases are for adults only.</p>
      <h2>Changes and liability</h2>
      <ul>
        <li>Credits are provided as is. We may change credit prices, packs and uses, and may end the credit system with notice.</li>
        <li>To the fullest extent allowed by law, GameBattles is not liable for indirect or lost-profit damages, and our total liability for any purchase is limited to the amount you paid for it.</li>
        <li>These terms are governed by the laws of Canada and the applicable province or territory, and do not limit any non-waivable rights under Canadian consumer law.</li>
        <li>GameBattles is not affiliated with PayPal, EA, Microsoft, Sony, Nintendo or any game publisher.</li>
      </ul>
      <p>
        <small>
          These Credit Terms form part of the GameBattles <Link href="/terms">Terms of Service</Link>.
          If there is any conflict, the Terms of Service prevail.
        </small>
      </p>
    </InfoPage>
  );
}
