# ARMHash Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}/...` belongs strictly to `userId` (`ownerId == userId == request.auth.uid`).
2. Private PII (`email`, `displayName`) lives isolated under `/users/{userId}/private/{docId}` and is readable only by its verified owner or the bootstrapped admin (`filiperibgame@gmail.com` with `email_verified == true`).
3. No unauthenticated access or blanket `isSignedIn()` reads/lists are permitted anywhere.
4. All document IDs (`userId`, `docId`, `configId`, `sessionId`) must pass `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars).
5. All `create` operations require exact key allowlists (`hasAll` + `hasOnly`) and server timestamps (`request.time`).
6. All `update` operations call the standalone `isValid*` blueprint helper, preserve immutable fields (`ownerId`, `createdAt`), enforce `affectedKeys().hasOnly(...)`, and enforce `updatedAt == request.time`.
7. `MiningSession` snapshots are append-only by the owner (no client updates to tamper with historical counts; owner or admin may delete).

## 2. The "Dirty Dozen" Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated read**: `GET /users/u1/minerConfig/default` with `auth = null`.
2. **Cross-user read**: `GET /users/u2/minerConfig/default` with `auth.uid = u1`.
3. **PII spoofing / cross-user profile read**: `GET /users/u2/private/profile` with `auth.uid = u1`.
4. **Unverified email admin spoof**: `GET /users/u2/private/profile` with `email = filiperibgame@gmail.com`, `email_verified = false`.
5. **OwnerId impersonation on create**: `CREATE /users/u1/minerConfig/default` with `ownerId: "u2"`.
6. **Shadow / ghost field injection**: `CREATE /users/u1/minerConfig/default` including `"isAdmin": true`.
7. **Invalid document ID poisoning**: `CREATE /users/u1/sessions/<1500-char string>` or containing `/$`.
8. **Type poisoning on update**: `UPDATE /users/u1/minerConfig/default` setting `threads: "999"` or `threads: 9999`.
9. **Client-forged timestamp**: `CREATE /users/u1/sessions/s1` with `createdAt` not equal to `request.time`.
10. **Immutable field mutation**: `UPDATE /users/u1/minerConfig/default` changing `ownerId` or `createdAt`.
11. **Session tampering**: `UPDATE /users/u1/sessions/s1` by non-admin owner trying to inflate `acceptedCount`.
12. **Blanket list query leak**: `LIST /users/u2/sessions` with `auth.uid = u1`.
