import "./styles.css";
import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";
import {
  Button,
  CommandPalette,
  english,
  french,
  pageAgent,
  Shell,
  UiProvider,
  useColorScheme,
} from "@repo/ui";
import {
  CalendarDays,
  CreditCard,
  FormInput,
  House,
  Kanban,
  Languages,
  Moon,
  Package,
  PanelsTopLeft,
  PilcrowLeft,
  ShoppingBag,
  Sun,
} from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { countStates, listOrders } from "./data/server.ts";
import { PageLink } from "./link.tsx";
import { BoardPage } from "./pages/board.tsx";
import { CalendarPage } from "./pages/calendar.tsx";
import { FieldsPage } from "./pages/fields.tsx";
import { HomePage } from "./pages/home.tsx";
import { OrderPage } from "./pages/order.tsx";
import { OrdersPage } from "./pages/orders.tsx";
import { ProductPage } from "./pages/product.tsx";
import { StatesPage } from "./pages/states.tsx";
import { go, usePath } from "./route.ts";

const languages = {
  en: { language: "en-GB", texts: english },
  fr: { language: "fr", texts: french },
};

const places = [
  { path: "/home", label: "Home", icon: <House aria-hidden />, Page: HomePage },
  { path: "/orders", label: "Orders", icon: <ShoppingBag aria-hidden />, Page: OrdersPage },
  { path: "/product", label: "Product", icon: <Package aria-hidden />, Page: ProductPage },
  { path: "/calendar", label: "Lessons", icon: <CalendarDays aria-hidden />, Page: CalendarPage },
  { path: "/board", label: "Enquiries", icon: <Kanban aria-hidden />, Page: BoardPage },
  { path: "/fields", label: "Fields", icon: <FormInput aria-hidden />, Page: FieldsPage },
  { path: "/states", label: "States", icon: <PanelsTopLeft aria-hidden />, Page: StatesPage },
] as const;

const school = places.slice(3, 5);

/** As in Studio: what is below an entry shows while somebody is in it. */
function menu(path: string) {
  const isIn = (place: (typeof places)[number]) => path.startsWith(place.path);
  const [home, orders, product, , , fields, states] = places.map((place) => ({
    ...place,
    link: <PageLink to={place.path} isOpen={isIn(place)} />,
  }));
  const [lessons] = school;
  return [
    home,
    orders && { ...orders, useCount: () => countStates()["toSend"] ?? 0 },
    product,
    lessons && {
      label: "School",
      icon: lessons.icon,
      link: <PageLink to={lessons.path} />,
      isUnfolded: school.some(isIn),
      places: school.map((place) => ({
        label: place.label,
        link: <PageLink to={place.path} isOpen={isIn(place)} />,
      })),
    },
    fields,
    states,
  ].filter((place) => place !== undefined);
}

function App() {
  const path = usePath();
  const [language, setLanguage] = useState<keyof typeof languages>("en");
  const [isRightToLeft, setIsRightToLeft] = useState(false);
  useEffect(() => {
    document.documentElement.lang = languages[language].language;
    document.documentElement.dir = isRightToLeft ? "rtl" : "ltr";
  }, [language, isRightToLeft]);
  const order = /^\/orders\/(\d+)$/u.exec(path)?.[1];
  const Page = places.find((place) => path.startsWith(place.path))?.Page ?? HomePage;

  return (
    <UiProvider
      {...languages[language]}
      timeZone="Asia/Kolkata"
      explain={(error) => error.message}
      loadPlaceForm={async (country) => {
        const form = placeForm(country, readerOf(languages[language].language, {}));
        if (!form) throw new Error(`There is no country ${country}.`);
        return form;
      }}
    >
      <Shell
        brand="Rangrez"
        home={<PageLink to="/home" />}
        search={<Palette />}
        menu={[{ places: menu(path) }]}
        account={
          <div className="flex gap-1">
            <SchemeButton />
            <Button
              variant="quiet"
              isIconOnly
              label={language === "en" ? "Français" : "English"}
              icon={<Languages aria-hidden />}
              onAction={() => setLanguage(language === "en" ? "fr" : "en")}
            />
            <Button
              variant="quiet"
              isIconOnly
              label={isRightToLeft ? "Left to right" : "Right to left"}
              icon={<PilcrowLeft aria-hidden />}
              onAction={() => setIsRightToLeft(!isRightToLeft)}
            />
          </div>
        }
      >
        {order === undefined ? <Page /> : <OrderPage key={order} id={order} />}
      </Shell>
    </UiProvider>
  );
}

function SchemeButton() {
  const { resolved, set } = useColorScheme();
  const isDark = resolved === "dark";
  return (
    <Button
      variant="quiet"
      isIconOnly
      label={isDark ? "Light" : "Dark"}
      icon={isDark ? <Sun aria-hidden /> : <Moon aria-hidden />}
      onAction={() => {
        set(isDark ? "light" : "dark");
      }}
    />
  );
}

const Palette = () => (
  <CommandPalette
    groups={[
      {
        label: "Pages",
        items: places.map(({ path, label, icon }) => ({
          id: path,
          label,
          icon,
          onAction: () => go(path),
        })),
      },
      {
        label: "Do",
        items: [
          {
            id: "newsletter",
            label: "Send the newsletter",
            icon: <CreditCard aria-hidden />,
            onAction: () => {},
            asks: {
              kind: "send",
              question: "Send the newsletter?",
              consequence: "1,204 people get “Indigo week” by email. You can't take it back.",
              confirm: "Send to 1,204 people",
            },
          },
        ],
      },
    ]}
    search={async (search) => {
      const view = { id: "", search, filters: {}, sort: null, columns: null };
      const { rows } = await listOrders(view, null);
      return [
        {
          label: "Orders",
          items: rows.slice(0, 6).map(({ id, number, buyer }) => ({
            id: `order-${id}`,
            label: `${number} ${buyer}`,
            icon: <ShoppingBag aria-hidden />,
            onAction: () => go(`/orders/${id}`),
          })),
        },
      ];
    }}
  />
);

// So that somebody can try in the console what an agent sees and does here.
Object.assign(window, { agent: pageAgent() });

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
