const monthlyVisits = 10_000
const secondsPerMonth = 30 * 86400
const locations = 3

function coldVisits(seed) {
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const visits = Array.from({ length: monthlyVisits }, () => ({
    time: random() * secondsPerMonth,
    location: Math.floor(random() * locations),
  })).sort((a, b) => a.time - b.time)
  const expires = Array(locations).fill(0)
  let cold = 0
  for (const { time, location } of visits) {
    if (time >= expires[location]) {
      cold++
      expires[location] = time + 30
    }
  }
  return cold
}

const counts = Array.from({ length: 7 }, (_, index) =>
  coldVisits(index + 1),
).sort((a, b) => a - b)
console.log({ monthlyVisits, locations, coldVisits: counts, median: counts[3] })
