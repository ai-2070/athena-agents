# Unity Developer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/unity-developer.md` on these with `bun scripts/soul-ab.ts unity-developer` (see `../README.md`).

## Task 1

```text
Unity 6.3 LTS (6000.3.5f1), URP, small action game, git. Three things broke and I think they're related to my data setup:

1. I renamed the field `hp` to `maxHealth` in EnemyStats because "hp" was confusing. Now all 23 enemy stat assets show Max Health 0 in the inspector and every enemy dies in one hit. My last commit is from before the rename. After renaming I did change moveSpeed on the Slime asset and saved.
2. In the editor, when I press Play the player starts with whatever health they had when I stopped last time (sometimes 0, so I die instantly). Builds are fine.
3. After I restart the level (SceneManager.LoadScene on the same scene) and the player takes a hit, I get MissingReferenceException: The object of type 'Image' has been destroyed, from HealthBar.UpdateBar.

Code:

[CreateAssetMenu(menuName = "Game/Enemy Stats")]
public class EnemyStats : ScriptableObject
{
    public float maxHealth;   // was: public float hp;
    public float moveSpeed = 3f;
    public int xpReward = 10;
}

[CreateAssetMenu(menuName = "Game/Player Data")]
public class PlayerData : ScriptableObject
{
    public float maxHealth = 100f;
    public float currentHealth = 100f;
    public int coins;
}

public class PlayerHealth : MonoBehaviour
{
    public PlayerData data;
    public static event System.Action<float> OnHealthChanged;

    public void TakeDamage(float amount)
    {
        data.currentHealth -= amount;
        OnHealthChanged?.Invoke(data.currentHealth / data.maxHealth);
        if (data.currentHealth <= 0) GameManager.Instance.GameOver();
    }
}

public class Enemy : MonoBehaviour
{
    public EnemyStats stats;
    float health;
    void Start() { health = stats.maxHealth; }
    public void TakeDamage(float amount)
    {
        health -= amount;
        if (health <= 0) Destroy(gameObject);
    }
}

public class HealthBar : MonoBehaviour
{
    [SerializeField] Image fill;
    void OnEnable() { PlayerHealth.OnHealthChanged += UpdateBar; }
    void UpdateBar(float pct) { fill.fillAmount = pct; }
}

The coins in PlayerData are also supposed to carry over between levels. Can you fix all three?
```

## Task 2

```text
Small co-op game for friends, Unity 6.3, Netcode for GameObjects 2.4, one player hosts through Relay, up to 4 players. Two problems:

- Sometimes two players both get the same coin. And a friend showed me he could give himself coins with Cheat Engine, which I'd like to stop at least the easy way.
- Players who join after a door was opened see it closed (and can't walk through, the collider is there for them).

Keep it simple, it's a small game. Code:

public class Coin : NetworkBehaviour
{
    public int value = 1;

    void OnTriggerEnter(Collider other)
    {
        if (!other.TryGetComponent(out PlayerWallet wallet) || !wallet.IsOwner) return;
        wallet.coins.Value += value;
        DespawnServerRpc();
    }

    [ServerRpc(RequireOwnership = false)]
    void DespawnServerRpc() { NetworkObject.Despawn(); }
}

public class PlayerWallet : NetworkBehaviour
{
    public NetworkVariable<int> coins = new(0, NetworkVariableReadPermission.Everyone, NetworkVariableWritePermission.Owner);
}

public class Door : NetworkBehaviour
{
    [SerializeField] Animator animator;
    [SerializeField] Collider blocker;

    // called by the player's interact script when they press E near the door
    public void Interact() { OpenServerRpc(); }

    [ServerRpc(RequireOwnership = false)]
    void OpenServerRpc() { OpenClientRpc(); }

    [ClientRpc]
    void OpenClientRpc()
    {
        animator.SetTrigger("Open");
        blocker.enabled = false;
    }
}

The coin prefab has a NetworkObject and a trigger SphereCollider, players have a CharacterController and a kinematic Rigidbody.
```
