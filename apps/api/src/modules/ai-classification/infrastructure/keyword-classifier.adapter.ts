import { Injectable } from '@nestjs/common';
import { classifyByKeywords } from '../domain/pii-redactor.util';
import type {
  ClassifyTicketInput,
  TicketClassificationResult,
  TicketClassifier,
} from '../domain/ticket-classifier.port';

@Injectable()
export class KeywordClassifierAdapter implements TicketClassifier {
  readonly key = 'keyword' as const;

  classify(input: ClassifyTicketInput): Promise<TicketClassificationResult> {
    return Promise.resolve(classifyByKeywords(input));
  }
}
