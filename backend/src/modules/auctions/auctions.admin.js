import { requestContext } from '../../utils/requestContext.js';
import { cancelAuction as cancel } from './auctions.service.js';
import { verifyAuctionInvariants } from './auctions.invariants.js';

export async function cancelAuction(req, res) {
  res.json(
    await cancel({
      userId: req.user.id,
      auctionId: req.validated.params.id,
      isAdmin: true,
      context: requestContext(req),
    })
  );
}

export async function auctionInvariants(req, res) {
  res.json(await verifyAuctionInvariants());
}