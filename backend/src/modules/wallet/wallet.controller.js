import * as walletService from './wallet.service.js';
import { requestContext } from '../../utils/requestContext.js';

function send(res, outcome) {
  if (outcome.replayed) res.set('Idempotent-Replayed', 'true');
  res.status(outcome.status).json(outcome.body);
}

export async function getWallet(req, res) {
  res.json({ wallet: await walletService.getWallet(req.user.id) });
}

export async function listTransactions(req, res) {
  res.json(await walletService.listTransactions(req.user.id, req.validated.query));
}

export async function deposit(req, res) {
  send(
    res,
    await walletService.deposit({
      userId: req.user.id,
      amountPaise: req.validated.body.amountPaise,
      idempotency: req.idempotency,
      context: requestContext(req),
    })
  );
}

export async function withdraw(req, res) {
  send(
    res,
    await walletService.withdraw({
      userId: req.user.id,
      amountPaise: req.validated.body.amountPaise,
      idempotency: req.idempotency,
      context: requestContext(req),
    })
  );
}