import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const SUPABASE_URL = 'https://lpbpxflxtzqjdyevlxpe.supabase.co';
const SUPABASE_KEY = 'sb_publishable_FsUqMQ13mO8EW92Rph_mbw_J--2rARa';

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);