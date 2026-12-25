/** For somebody whose bank takes some days. `title` is what they paid for, if they wait for anything. */
export const PaymentOnItsWay = ({ title }: { title: string | null }) =>
  title && (
    <output className="bg-sun/60 border-brass block border-l-4 px-3 py-2 font-medium">
      Your payment for “{title}” is on its way. As soon as your bank confirms it, you get an email.
    </output>
  );
