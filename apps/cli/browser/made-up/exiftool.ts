#!/usr/bin/env bun
import process from 'node:process';
import { takenAt } from './folders.ts';

const args = process.argv.slice(2);
const isPhoto = (file: string) => file.endsWith('.jpg');

const files = args.filter(isPhoto);

process.stdout.write(
  files.length === 0
    ? ''
    : JSON.stringify(
        files.map((file) => ({
          SourceFile: file,
          SubSecDateTimeOriginal: takenAt(file),
          FileModifyDate: takenAt(file),
          Model: 'ILCE-7M4',
          Orientation: 1,
          ImageSize: '480 320',
        })),
      ),
);
