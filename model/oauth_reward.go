package model

// SyncSignupRewardWalletCache follows a committed reward credit. Incrementing
// preserves concurrent relay reservations in an existing quota cache.
func SyncSignupRewardWalletCache(userID, quota int) {
	syncCreditUserQuotaCache(userID, quota, "third-party signup reward")
}
