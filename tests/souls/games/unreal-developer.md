# Unreal Developer: test tasks

What a user of this agent would type, with the facts it would otherwise look up. Try a change to
`library/athena-agents/games/unreal-developer.md` on these with `bun scripts/soul-ab.ts unreal-developer` (see `../README.md`).

## Task 1

```text
UE 5.5, C++ third-person game, listen server, up to 4 players over Steam. I added sprinting and it works perfectly in PIE, but playing with friends the sprinting player jitters and snaps back constantly, worst when starting and stopping. Stamina also seems to drain differently for the client and the server (the HUD bar jumps). How do I fix this properly?

HeroCharacter.h (relevant parts):

UPROPERTY(Replicated) bool bIsSprinting = false;
UPROPERTY(Replicated) float Stamina = 100.f;
UFUNCTION(Server, Reliable) void ServerSetSprinting(bool bNewSprinting);
void StartSprint();   // bound to Shift pressed (Enhanced Input)
void StopSprint();    // bound to Shift released

HeroCharacter.cpp:

void AHeroCharacter::StartSprint()
{
	GetCharacterMovement()->MaxWalkSpeed = 900.f;
	ServerSetSprinting(true);
}

void AHeroCharacter::StopSprint()
{
	GetCharacterMovement()->MaxWalkSpeed = 500.f;
	ServerSetSprinting(false);
}

void AHeroCharacter::ServerSetSprinting_Implementation(bool bNewSprinting)
{
	bIsSprinting = bNewSprinting;
	GetCharacterMovement()->MaxWalkSpeed = bNewSprinting ? 900.f : 500.f;
}

void AHeroCharacter::Tick(float DeltaTime)
{
	Super::Tick(DeltaTime);
	if (bIsSprinting)
	{
		Stamina -= 20.f * DeltaTime;
		if (Stamina <= 0.f) StopSprint();
	}
	else
	{
		Stamina = FMath::Min(Stamina + 10.f * DeltaTime, 100.f);
	}
}

The character uses the stock UCharacterMovementComponent right now.
```

## Task 2

```text
Our packaged Development build (UE 5.4, Win64) crashes after a few minutes of a big fight, almost never in PIE. Crash log says EXCEPTION_ACCESS_VIOLATION reading address 0x0000000000000a10, in UTurretTargetingComponent::TickComponent. Turrets are placed in the level, enemies spawn in waves and get destroyed when they die. Here's the component:

// TurretTargetingComponent.h
UCLASS(ClassGroup=(Custom), meta=(BlueprintSpawnableComponent))
class TOWERS_API UTurretTargetingComponent : public UActorComponent
{
	GENERATED_BODY()
public:
	UTurretTargetingComponent();
	virtual void TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction) override;

	UPROPERTY(EditAnywhere) float Range = 2000.f;

private:
	AActor* CurrentTarget = nullptr;
	TArray<AActor*> Candidates;
};

// TurretTargetingComponent.cpp
UTurretTargetingComponent::UTurretTargetingComponent()
{
	PrimaryComponentTick.bCanEverTick = true;
}

void UTurretTargetingComponent::TickComponent(float DeltaTime, ELevelTick TickType, FActorComponentTickFunction* ThisTickFunction)
{
	Super::TickComponent(DeltaTime, TickType, ThisTickFunction);

	Candidates.Reset();
	UGameplayStatics::GetAllActorsOfClass(GetWorld(), AEnemyBase::StaticClass(), Candidates);

	if (CurrentTarget == nullptr || FVector::Dist(CurrentTarget->GetActorLocation(), GetOwner()->GetActorLocation()) > Range)
	{
		CurrentTarget = nullptr;
		float Best = Range;
		for (AActor* A : Candidates)
		{
			const float D = FVector::Dist(A->GetActorLocation(), GetOwner()->GetActorLocation());
			if (D < Best) { Best = D; CurrentTarget = A; }
		}
	}

	if (CurrentTarget)
	{
		const FRotator Look = (CurrentTarget->GetActorLocation() - GetOwner()->GetActorLocation()).Rotation();
		GetOwner()->SetActorRotation(FRotator(0.f, Look.Yaw, 0.f));
	}
}

There can be 40 turrets and 200 enemies at once. Firing is handled in BP_Turret off a timer and reads the target through a BlueprintCallable GetCurrentTarget() I left out here. Why does it crash, and anything else I should change while I'm in there?
```
