/** For somebody whose bank takes some days. `title` is what they paid for, if they wait for anything. */
export const PaymentOnItsWay = ({ title }: { title: string | null }) =>
  title && (
    <output className="bg-jasmine text-ink border-mango block border-l-8 px-4 py-3 font-medium">
      Your payment for “{title}” is on its way. As soon as your bank confirms it, you get an email.
    </output>
  );
