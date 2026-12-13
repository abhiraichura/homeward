import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { DataExport } from '@homeward/shared';

/** Save the person's data as a JSON file and open the share sheet so they can keep it. */
export async function saveExport(data: DataExport): Promise<'shared' | 'saved'> {
  const name = `homeward-data-${data.exportedAt.slice(0, 10)}.json`;
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(JSON.stringify(data, null, 2));
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Your Homeward data', UTI: 'public.json' });
    return 'shared';
  }
  return 'saved';
}
