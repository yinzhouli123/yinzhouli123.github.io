import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const lookupSchema = z.object({
  task: z.string(),
  answer: z.string().optional(),
  section: z.string(),
  checks: z.array(z.object({ key: z.string(), reading: z.string() })).min(1),
});

const searchSchema = z.object({
  keywords: z.string().optional(),
  referenceTerms: z.array(z.string()).optional(),
  sections: z.array(z.object({ heading: z.string(), aliases: z.array(z.string()) })).optional(),
});

const articleSchema = z.object({
  search: searchSchema.optional(),
  lookup: lookupSchema.optional(),
  title: z.string(),
  summary: z.string(),
  category: z.string(),
  date: z.string(),
  order: z.number().default(99),
  readingTime: z.number().default(5),
});

const handbookSchema = z.object({
  title: z.string(),
  shortTitle: z.string().optional(),
  printSheet: z.object({ task: z.string(), format: z.string() }).optional(),
  search: searchSchema.optional(),
  lookup: lookupSchema,
  summary: z.string(),
  category: z.string(),
  date: z.string(),
  order: z.number().default(99),
  readingTime: z.number().default(10),
  spineColor: z.string().default('#2b7a6c'),
});

const articles = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/articles' }),
  schema: articleSchema,
});

const handbooks = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/handbooks' }),
  schema: handbookSchema,
});

export const collections = { articles, handbooks };
