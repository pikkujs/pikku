import type { NamedSingletonServices } from '#pikku/pikku-services.gen.js'

// Compiled against the generated named services, never executed.
export async function verifyTypes({ timeSeries }: NamedSingletonServices) {
  const { heartRate, mood } = timeSeries.health.scope('ada')
  const beats: number | undefined = (await heartRate.latest())?.value
  const feeling: string | undefined = (await mood.at(0))?.value
  // @ts-expect-error a heart rate is a number
  await heartRate.record('72')
  // @ts-expect-error text cannot be averaged
  await mood.aggregate({ from: 0, to: 1, interval: '1h', aggregation: 'avg' })
  // @ts-expect-error a reader cannot write
  await timeSeries.health.reader('ada').heartRate.record(1)
  // @ts-expect-error no definition has this name
  void timeSeries.finance
  return { beats, feeling }
}
