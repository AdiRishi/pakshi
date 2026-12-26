# Addresses

What an address needs in each country, by what names, in what order, and how the post writes it.

- **`@repo/addresses`** is for pages: `readPlace` checks what somebody typed, `tidyPostcode` and `regionsAt` help while they type. All of them take a `PlaceForm`, which is plain data for one country in one language.
- **`@repo/addresses/world`** has all countries, so only the Runtime loads it. `placeForm` makes the form of a country, and `addressLines` writes an address. A page gets its form from `/pakshi/addresses/IN`, and `UiProvider` asks for it with `loadPlaceForm`.
- **`@repo/addresses/schema`** has the schemas of `Place` and `Address`. There is one form of an address everywhere: `line1`, `line2`, `city`, `region`, `postcode` and `country`, with an empty text for what is left out. An `Address` also has a name and a phone number.

`region` is the code of ISO 3166-2 without the country, such as "MH". Where the code says nothing to people, as in India, `addressLines` writes the name.

A postcode that belongs to another state than the chosen one isn't refused. The lists are never quite complete, and somebody whose address is right must be able to order. The page chooses the state again whenever the postcode changes.

## The data

`src/world.gen.ts` is a part of the [address data](https://github.com/google/libaddressinput) that Google keeps for Android and Chrome, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `pnpm read-google` brings it up to date. Read the diff, and run the tests, which try Google's own example of every country.
