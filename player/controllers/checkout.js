import { observeCheckout, stripeTab } from '../shared/components/dashboard/client/stripe-checkout.ts';

export async function openStripe(session, plan, signal, title) {
  if (!['plus_monthly','plus_annual'].includes(plan)) throw Error('unknown_offer');
  const { tab } = await stripeTab(title, signal, () => session.billing(plan, signal), session.isCurrent);
  return tab;
}

export function watchCheckout({ session, signal, popup, confirmed, resume, timeout }) {
  return observeCheckout({
    signal, timeout,
    async read(life) {
      const account = await session.billing(null, life);
      if (life.aborted) return true;
      if (!session.isCurrent()) timeout();
      else if (account.plus_active === true) confirmed();
      else if (account.checkout?.state === 'ended' || (popup?.closed && account.checkout?.state === 'open'))
        resume();
      else return false;
      return true;
    },
  });
}
