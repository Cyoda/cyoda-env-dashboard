/**
 * zod, which checks workflows inside @cyoda/workflow-core, tries once whether it
 * may turn text into code. The Content-Security-Policy forbids that: zod goes on
 * without, but the browser reports a violation. This tells zod not to try. The
 * setting is shared by all copies of zod in the page, and has to come before
 * the first schema is made: import this file before @cyoda/workflow-core.
 */
import { config } from 'zod/v4/core';

config({ jitless: true });
